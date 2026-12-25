-- Tests of supabase_uplift_factors.sql: who may change the factors, what is refused, what is kept. TEST DATABASE ONLY.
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
declare lead text := 'zu.lead@yes4all.com'; mgr text := 'zu.mgr@yes4all.com'; who text; r text; x record; v uplift_factor_sets; v_first uplift_factor_sets; n int; v_rows int; deals jsonb;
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

  -- E08-REQ-14: no deal was touched
  perform pg_temp.ok(deals is not distinct from (select jsonb_agg(to_jsonb(d) order by id) from deal_plan d), 'every deal as it was');
end $$;
rollback;
select 'all passed' result;
