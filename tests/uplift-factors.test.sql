-- Tests of supabase_uplift_factors.sql and supabase_uplift_monthly.sql: who may change the factors, what is refused, what is kept. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/uplift-factors.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
create function pg_temp.is(p_got text, p_like text, p_name text) returns void language plpgsql as $$
begin if p_got not like p_like then raise exception 'FAILED: % (got: %)', p_name, p_got; end if; end $$;
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  if p_sql ~ '^select' then execute p_sql into v; else execute p_sql; end if;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok ' || coalesce(v, '');
exception when others then return sqlstate || ' ' || sqlerrm;
end $$;
create function pg_temp.top() returns bigint language sql volatile as $$ select max(id) from uplift_factor_sets $$;
-- the table in use with p on top, sent by somebody
create function pg_temp.save(p_who text, p_table text, p jsonb, p_reason text default 'test', p_id bigint default null) returns text language plpgsql volatile as $$
declare v uplift_factor_sets;
begin
  select * into v from uplift_factor_sets where id = pg_temp.top();
  return pg_temp.try(p_who, format('select save_uplift_factors(%L, %L, %L, %L) ->> ''id''', coalesce(p_id, v.id), p_table, case when p_table = 'discount' then v.discount else v.type end || p, p_reason));
end $$;

insert into team_members (username, display_name, pic_name, role) values ('zu.lead', 'Zu Lead', null, 'leader'), ('zu.mgr', 'Zu Mgr', null, 'manager'), ('zu.pic', 'Zu Pic', 'Zu Pic', 'pic'), ('zu.view', 'Zu View', 'Zu Pic', 'viewer');
insert into guest_accounts (email) values ('zu.guest@example.com');

do $$
declare lead text := 'zu.lead@yes4all.com'; mgr text := 'zu.mgr@yes4all.com'; who text; r text; x record; v uplift_factor_sets; v_first uplift_factor_sets; n int; v_rows int; deals jsonb; m1 bigint; m2 bigint; v_model bigint; v_day date; h jsonb; one jsonb;
begin
  -- the change of the leader starts from the factors of the BRD, whatever is on the test database
  insert into uplift_factor_sets (type, discount, changed) values ('{"Price Discount": 1, "Coupon": 1.15, "VPC": 1.15, "VM Deal": 1.2, "PED": 1.2, "Best Deal": 1.25, "Lightning Deal": 1.5}', '{"0": 1.05, "10": 1.1, "20": 1.3, "30": 1.5, "40": 2.5}', 'start') returning * into v_first;
  select jsonb_agg(to_jsonb(d) order by id) into deals from deal_plan d;

  -- E08-REQ-19: everybody signed in reads, without the emails; only a leader or manager changes
  -- (a guest only in the read-only transaction the API opens for a GET, which cannot be set here)
  foreach who in array array[lead, 'zu.pic@yes4all.com', 'zu.view@yes4all.com'] loop
    perform pg_temp.is(pg_temp.try(who, 'select type ->> ''Best Deal'' from uplift_factor_sets order by id desc limit 1'), 'ok 1.25', 'reads: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'select changed_by from uplift_factor_sets limit 1'), '42501%', 'no emails: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'update uplift_factor_sets set reason = ''x'''), '42501%', 'no write: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'delete from uplift_factor_sets'), '42501%', 'no delete: ' || who);
  end loop;
  foreach who in array array['zu.pic@yes4all.com', 'zu.view@yes4all.com', 'zu.guest@example.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.save(who, 'type', '{"Best Deal": 1.1}'), '42501%', 'cannot change: ' || who);
    perform pg_temp.is(pg_temp.try(who, format('select restore_uplift_factors(%s, %s, ''x'')', v_first.id, v_first.id)), '42501%', 'cannot restore: ' || who);
  end loop;
  perform pg_temp.is(pg_temp.try('anon', 'select id from uplift_factor_sets limit 1'), '42501%', 'not signed in: reads nothing');
  perform pg_temp.is(pg_temp.try('nobody@example.com', 'select count(*) from uplift_factor_sets'), 'ok 0', 'no member: no row');
  perform pg_temp.is(pg_temp.try(lead, 'select uplift_for_change(1)'), '42501%', 'the parts cannot be called');

  -- E08-REQ-10, 13, 16: what is refused, and nothing is written then
  for x in select * from (values ('type', '{"Best Deal": 0.4}'::jsonb, 'Hệ số "Best Deal": phải từ 0.5 đến 5%'), ('type', '{"Best Deal": 5.1}', '%phải từ 0.5 đến 5%'), ('type', '{"Best Deal": 1.234}', '%tối đa 2 số lẻ%'), ('type', '{"Best Deal": "1.1"}', '%phải là số%'),
    ('type', '{"Best Deal": null}', '%phải là số%'), ('type', '{"Best Deal": 1.1, "20": 1.4}', 'Mỗi lần chỉ đổi được một bảng%'), ('discount', '{"20": 1.4, "Best Deal": 1.1}', 'Mỗi lần chỉ đổi được một bảng%'), ('both', '{"Best Deal": 1.1}', 'Mỗi lần chỉ đổi được một bảng%'),
    (null, '{"Best Deal": 1.1}', 'Mỗi lần chỉ đổi được một bảng%'), ('type', '{"Super Deal": 1.1}', '%dòng lạ%'), ('type', '{}', 'Chưa đổi hệ số nào%'), ('type', '{"Best Deal": 1.250}', 'Chưa đổi hệ số nào%')) t(tab, p, why) loop
    perform pg_temp.is(pg_temp.save(lead, x.tab, x.p), '22023 ' || x.why, 'refused: ' || x.p::text);
  end loop;
  perform pg_temp.is(pg_temp.try(lead, format('select save_uplift_factors(%s, ''type'', ''{"Best Deal": 1.1}'', ''x'')', v_first.id)), '22023 Bảng hệ số chưa đủ%', 'every line is needed');
  perform pg_temp.is(pg_temp.try(lead, format('select save_uplift_factors(%s, ''type'', ''{"type": {}, "discount": {}}'', ''x'')', v_first.id)), '22023 Mỗi lần%', 'both tables at once');
  foreach r in array array['', E' \n'] loop perform pg_temp.is(pg_temp.save(lead, 'type', '{"Best Deal": 1.1}', r), '22023 Lý do: cần ghi%', 'a reason is needed'); end loop;
  perform pg_temp.is(pg_temp.save(lead, 'type', '{"Best Deal": 1.1}', null), '22023 Lý do: cần ghi%', 'a reason is needed');
  perform pg_temp.is(pg_temp.save(lead, 'type', '{"Best Deal": 1.1}', repeat('x', 2001)), '22023 Lý do: quá dài%', 'not too long');
  perform pg_temp.ok(pg_temp.top() = v_first.id, 'nothing written by any of them');

  -- E08-REQ-10: saved with who, when and why; the other table stays, and the old values are the row before
  perform pg_temp.is(pg_temp.save(lead, 'type', '{"Best Deal": 1.1, "Lightning Deal": 5}', '  Bán thấp hơn  '), 'ok %', 'the leader saves');
  select * into v from uplift_factor_sets where id = pg_temp.top();
  perform pg_temp.ok((v.changed, v.reason, v.changed_by, v.changed_by_name, v.type ->> 'Best Deal', v.type ->> 'Lightning Deal', v.type ->> 'Coupon') = ('type', 'Bán thấp hơn', lead, 'Zu Lead', '1.1', '5', '1.15') and v.discount = v_first.discount and v.changed_at > now() - interval '1 minute', 'who, why, only what was typed');
  -- E08-REQ-17: the second one is refused
  perform pg_temp.is(pg_temp.save(mgr, 'discount', '{"30": 1.6}', 'x', v_first.id), 'PT409 Hệ số vừa được Zu Lead đổi%', 'read before the last change');
  -- E08-REQ-16: a deeper discount with a lower factor is saved
  perform pg_temp.is(pg_temp.save(mgr, 'discount', '{"30": 1.2, "0": 0.5}'), 'ok %', 'deeper and lower: only the page warns');
  -- E08-REQ-15: the first set again: both tables, a new row
  perform pg_temp.is(pg_temp.try(mgr, format('select restore_uplift_factors(%s, %s, null)', pg_temp.top(), v_first.id)), '22023 Lý do%', 'a reason here too');
  perform pg_temp.is(pg_temp.try(mgr, format('select restore_uplift_factors(%s, %s, ''x'')', v_first.id, v_first.id)), 'PT409%', 'nor over the change of somebody else');
  perform pg_temp.is(pg_temp.try(mgr, format('select restore_uplift_factors(%s, 0, ''x'')', pg_temp.top())), '22023 Không có bộ%', 'no such set');
  perform pg_temp.is(pg_temp.try(mgr, format('select restore_uplift_factors(%s, %s, ''Về lại'')', pg_temp.top(), v_first.id)), 'ok %', 'the manager restores');
  select * into v from uplift_factor_sets where id = pg_temp.top();
  perform pg_temp.ok((v.type, v.discount, v.changed, v.restored_id, v.reason, v.changed_by_name) = (v_first.type, v_first.discount, 'restore', v_first.id, 'Về lại', 'Zu Mgr'), 'both tables as they were');
  perform pg_temp.is(pg_temp.try(mgr, format('select restore_uplift_factors(%s, %s, ''x'')', pg_temp.top(), v_first.id)), '22023 Bộ này giống%', 'the one in use already');
  select count(*) into n from uplift_factor_sets where id > v_first.id; perform pg_temp.ok(n = 3, 'three lines of history');

  -- the formula learned from past deals: a run changes nothing by itself, a leader or manager takes it into use and can go back
  insert into uplift_models (sales_from, sales_to, deals, skus, model, scores) values ('2026-01-01', '2026-11-30', 80, 20, '{"v": 1, "start": 0.1, "coef": {}, "pl": {}, "sku": {}}', '{}') returning id into m1;
  insert into uplift_models (sales_from, sales_to, deals, skus, model, scores) values ('2026-01-01', '2026-12-31', 90, 21, '{"v": 1, "start": 0.2, "coef": {}, "pl": {}, "sku": {}}', '{}') returning id into m2;
  perform pg_temp.ok((select model_id is null from uplift_factor_sets where id = pg_temp.top()), 'a run changes nothing');
  foreach who in array array[lead, 'zu.pic@yes4all.com', 'zu.view@yes4all.com'] loop
    perform pg_temp.is(pg_temp.try(who, format('select deals from uplift_models where id = %s', m1)), 'ok 80', 'reads the formula: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'update uplift_models set deals = 1'), '42501%', 'no write: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'insert into uplift_models (sales_from, sales_to, deals, skus, model, scores) values (''2026-01-01'', ''2026-11-30'', 1, 1, ''{"start": 1, "coef": {}}'', ''{}'')'), '42501%', 'no insert: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'select uplift_history(''2026-01-01'')'), '42501%', 'no history: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'select uplift_monthly_secret()'), '42501%', 'no secret: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'select uplift_monthly_enqueue()'), '42501%', 'cannot start a run: ' || who);
  end loop;
  perform pg_temp.is(pg_temp.try('nobody@example.com', 'select count(*) from uplift_models'), 'ok 0', 'no member: no formula');
  perform pg_temp.is(pg_temp.try('anon', 'select id from uplift_models limit 1'), '42501%', 'not signed in: no formula');
  foreach who in array array['zu.pic@yes4all.com', 'zu.view@yes4all.com', 'zu.guest@example.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.try(who, format('select use_uplift_model(%s, %s, ''x'')', pg_temp.top(), m1)), '42501%', 'cannot take it into use: ' || who);
  end loop;
  perform pg_temp.is(pg_temp.try(lead, format('select use_uplift_model(%s, 0, ''x'')', pg_temp.top())), '22023 Không có công thức%', 'no such formula');
  perform pg_temp.is(pg_temp.try(lead, format('select use_uplift_model(%s, null, ''x'')', pg_temp.top())), '22023 Đang dùng hai bảng%', 'the tables are in use already');
  perform pg_temp.is(pg_temp.try(lead, format('select use_uplift_model(%s, %s, '' '')', pg_temp.top(), m1)), '22023 Lý do%', 'a reason here too');
  perform pg_temp.is(pg_temp.try(lead, format('select use_uplift_model(%s, %s, ''x'')', v_first.id, m1)), 'PT409%', 'nor over the change of somebody else');
  perform pg_temp.is(pg_temp.try(lead, format('select use_uplift_model(%s, %s, ''Sát hơn'')', pg_temp.top(), m1)), 'ok %', 'the leader takes it into use');
  select * into v from uplift_factor_sets where id = pg_temp.top(); v_model := v.id;
  perform pg_temp.ok((v.model_id, v.changed, v.reason, v.changed_by_name, v.type, v.discount) = (m1, 'model', 'Sát hơn', 'Zu Lead', v_first.type, v_first.discount), 'who, why, and the two tables stay for later');
  perform pg_temp.is(pg_temp.try(lead, format('select use_uplift_model(%s, %s, ''x'')', pg_temp.top(), m1)), '22023 Đang dùng công thức này%', 'the one in use already');
  perform pg_temp.is(pg_temp.save(lead, 'type', '{"Best Deal": 1.1}'), '22023 Đang dùng công thức mới%', 'a table that is not in use is not changed');
  perform pg_temp.is(pg_temp.try(mgr, format('select use_uplift_model(%s, %s, ''Bản tháng 12'')', pg_temp.top(), m2)), 'ok %', 'the next formula');
  perform pg_temp.is(pg_temp.try(mgr, format('select restore_uplift_factors(%s, %s, ''Về bản trước'')', pg_temp.top(), v_model)), 'ok %', 'an old set brings its formula back');
  perform pg_temp.ok((select (model_id, changed) = (m1, 'restore') from uplift_factor_sets where id = pg_temp.top()), 'the formula of that set');
  perform pg_temp.is(pg_temp.try(mgr, format('select use_uplift_model(%s, null, ''Về hai bảng'')', pg_temp.top())), 'ok %', 'the two tables again');
  perform pg_temp.ok((select model_id is null and changed = 'tables' and type = v_first.type from uplift_factor_sets where id = pg_temp.top()), 'no formula in use');
  perform pg_temp.is(pg_temp.save(lead, 'type', '{"Best Deal": 1.1}'), 'ok %', 'and they can be changed again');

  -- what a run learns from: one number a day per SKU, 0 for a day without a row, never the day that is still running
  v_day := (now() at time zone 'America/Los_Angeles')::date;
  insert into skus (sku, asin, main_pl) values ('ZU01', 'ZUASIN0001', ' Zu Line ');
  insert into sales_daily (sku, date, units, gmv, promo, promo_deal) values ('ZU01', v_day - 3, 5, 100, 12.345, 12.345), ('ZU01', v_day - 1, 7, 140, 0, 0), ('ZU01', v_day, 99, 99, 99, 99);
  insert into keepa_daily (asin, day, buybox) values ('ZUASIN0001', v_day - 3, 19.99), ('ZUASIN0001', v_day - 2, 20.5);
  h := uplift_history(v_day - 3); select e into one from jsonb_array_elements(h -> 'skus') e where e ->> 'sku' = 'ZU01';
  perform pg_temp.ok(h ->> 'from' = (v_day - 3)::text and h ->> 'to' = (v_day - 1)::text and h ->> 'days' = '3', 'the days');
  perform pg_temp.ok(one = '{"sku": "ZU01", "pl": "Zu Line", "units": [5, 0, 7], "gmv": [100, 0, 140], "promo": [12.35, 0, 0], "deal": [12.35, 0, 0], "coupon": [0, 0, 0], "discount": [0, 0, 0], "price": [19.99, 20.5, 0]}'::jsonb, 'the numbers of a SKU: ' || one::text);
  begin perform uplift_monthly_enqueue(); raise exception 'FAILED: the test database calls production'; exception when others then perform pg_temp.is(sqlerrm, 'Test database:%', 'no call to production from here'); end;

  -- E08-REQ-14: no deal was touched
  perform pg_temp.ok(deals is not distinct from (select jsonb_agg(to_jsonb(d) order by id) from deal_plan d), 'every deal as it was');
end $$;
rollback;
select 'all passed' result;
