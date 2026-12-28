-- Tests of supabase_deal_amazon.sql and of what supabase_sku_alerts.sql does for the deals: which ASINs the Keepa job reads, what it stores, who may read it, and that the alerts of
-- the home page stay as they are. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/deal-amazon.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs and numbers.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
create function pg_temp.a(i int) returns text language sql immutable as $$ select 'B0ZBTEST' || lpad(i::text, 2, '0') $$;
-- one statement for somebody: its value, or the error code
create function pg_temp.run(p_who text, p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  execute p_sql into v;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then return to_jsonb(sqlstate);
end $$;
create function pg_temp.due() returns text language sql as $$ select coalesce(string_agg(right(d, 2), ',' order by d), '') from keepa_asins_due(100000) d where d like 'B0ZBTEST%' $$;
create function pg_temp.alerts() returns jsonb language sql as $$ select jsonb_build_object('watch', (select jsonb_agg(w.asin order by w.asin) from v_keepa_watch w), 'price', (select jsonb_agg(to_jsonb(p) - 'keepa_at' order by p.asin) from v_alert_price p),
  'listing', (select jsonb_agg(to_jsonb(l) - 'keepa_at' order by l.asin) from v_alert_listing l)) $$;

insert into team_members (username, display_name, pic_name, role) values ('zb.lead', 'Zb Lead', null, 'leader'), ('zb.view', 'Zb View', null, 'viewer');
insert into skus (sku, asin, product_name, main_pl, pic, lifecycle, channel) select 'ZB' || lpad(i::text, 2, '0'), pg_temp.a(i), 'x', 'Zb Line', 'Zb One', case when i = 1 then 'Normal' else 'Withdrawal' end, 'DI' from generate_series(1, 12) i;
insert into product_asins (asin, sku, asin_status) values (pg_temp.a(1), 'ZB01', 'active'), (pg_temp.a(2), 'ZB02', 'active');
insert into price_reference (sku, rrp_low, rrp_high) values ('ZB01', 20, 25), ('ZB02', 20, 25);

do $$
declare lead text := 'zb.lead@yes4all.com'; who text; r jsonb; x jsonb; was jsonb; t date := (now() at time zone 'America/Los_Angeles')::date; vn date := (now() at time zone 'Asia/Ho_Chi_Minh')::date; q text;
begin
  -- before any deal: the SKU of the alerts only, read by the job as it was
  perform pg_temp.ok(pg_temp.due() = '01', 'without deals the watch list: ' || pg_temp.due());
  perform upsert_keepa_api(jsonb_build_array(jsonb_build_object('asin', pg_temp.a(1), 'parent_asin', 'B0ZBPARENT', 'buybox_current', 30, 'coupon_pct', 10)));
  drop table pg_temp._k;   -- goes by itself at the end of a transaction, and this is still the same one
  perform pg_temp.ok((select read_at is null and badge_type is null and buybox_current = 30 and coupon_pct = 10 from keepa_master_daily where asin = pg_temp.a(1) and day = vn), 'the function of before: price and coupon, no read of the badge');
  was := pg_temp.alerts(); perform pg_temp.ok(was -> 'price' @> jsonb_build_array(jsonb_build_object('asin', pg_temp.a(1), 'diff', 5)), 'the price alert is there: ' || (was -> 'price')::text);
  -- E07-REQ-67. 2 runs, 3 begins in 7 days, 4 in 8, 5 ended yesterday, 6 ends today, 7 Cancelled, 8 removed, 9 VM deal that runs, 10 VM deal that does not, 11 VM deal without a decision, 12 no deal
  insert into deal_plan (sku, type, start_date, end_date, price, funding, status, removed_at, created_by, updated_by) values
    ('ZB02', 'Best Deal', t - 2, t + 5, 25, 1, 'Live', null, 'x', 'x'), ('ZB03', 'Coupon', t + 7, t + 9, 25, 1, 'New', null, 'x', 'x'), ('ZB04', 'Coupon', t + 8, t + 9, 25, 1, 'New', null, 'x', 'x'), ('ZB05', 'PED', t - 3, t - 1, 25, 1, 'Live', null, 'x', 'x'),
    ('ZB06', 'PED', t - 3, t, 25, 1, 'Live', null, 'x', 'x'), ('ZB07', 'PED', t, t + 3, 25, 1, 'Cancelled', null, 'x', 'x'), ('ZB08', 'PED', t, t + 3, 25, 1, 'New', now(), 'x', 'x');
  insert into vm_lists (month, status, opened_by, close_no, closed_at, round_no, locked_at) values ('2043-01-01', 'closed', 'x', 1, now(), 1, now());
  insert into vm_deal_asins (month, asin, sku, status, price, funding, price_round, final, final_reason, final_at, final_by, start_date, end_date, numbers) values ('2043-01-01', pg_temp.a(9), 'ZB09', 'accepted', 20, 1, 1, 'run', null, now(), 'x', t, t + 3, '{}'), ('2043-01-01', pg_temp.a(10), 'ZB10', 'declined', 20, 1, 1, 'skip', 'x', now(), 'x', t, t + 3, null),
    ('2043-01-01', pg_temp.a(11), 'ZB11', 'pending', 20, 1, 1, null, null, null, null, t, t + 3, null);
  perform pg_temp.ok(pg_temp.due() = '02,03,06,09', 'deals that run or start in 7 days: ' || pg_temp.due());
  -- E07-REQ-66, 68: a badge, none, and no answer
  perform upsert_keepa_api(jsonb_build_array(
    jsonb_build_object('asin', pg_temp.a(2), 'parent_asin', 'B0ZBPARENT', 'buybox_current', 29, 'coupon_amount', 5, 'badge_read', true, 'badge_type', 'LIMITED_TIME_DEAL', 'badge_text', 'Limited time deal', 'bsr', 4321, 'keepa_last_update', '2027-01-07T13:00:00'),
    jsonb_build_object('asin', pg_temp.a(3), 'parent_asin', '', 'buybox_current', 19, 'badge_read', true, 'keepa_last_update', '2027-01-07T13:00:00'), jsonb_build_object('asin', pg_temp.a(6), 'parent_asin', null, 'badge_read', true)));
  perform pg_temp.ok((select (badge_type, badge_text, bsr, read_at, keepa_last_update, buybox_current, coupon_amount) = ('LIMITED_TIME_DEAL', 'Limited time deal', 4321, now(), timestamp '2027-01-07 13:00', 29::numeric, 5::numeric) from keepa_master_daily where asin = pg_temp.a(2) and day = vn), 'badge, BSR and times stored');
  perform pg_temp.ok((select badge_type is null and badge_text is null and bsr is null and read_at = now() and keepa_last_update is not null from keepa_master_daily where asin = pg_temp.a(3) and day = vn), 'no badge');
  perform pg_temp.ok((select read_at = now() and keepa_last_update is null from keepa_master_daily where asin = pg_temp.a(6) and day = vn), 'no answer');
  perform pg_temp.ok(pg_temp.due() = '09', 'read once a day: ' || pg_temp.due());
  -- E07-REQ-78: the alerts of the home page do not know the ASINs read for their deal, also when one gets another parent and its price is out of the range
  perform pg_temp.ok(pg_temp.alerts() = was, 'watch list, price and listing alerts as before');
  perform pg_temp.ok((select parent_asin_ok = 'B0ZBPARENT' from product_asins where asin = pg_temp.a(1)) and (select parent_asin_ok is null from product_asins where asin = pg_temp.a(2)), 'the listing baseline: of the watch list only');
  -- the answer for the page
  insert into keepa_master_daily (asin, day, buybox_current, coupon_pct, loaded_at) values (pg_temp.a(2), vn - 3, 31, null, now() - interval '3 days'), (pg_temp.a(2), vn - 4, 32, null, now());
  insert into keepa_daily (asin, day, buybox, bsr) values (pg_temp.a(2), t - 1, 29.99, 5000), (pg_temp.a(2), t - 40, 1, 1), (pg_temp.a(12), t, 1, 1);
  q := format('select deal_amazon(%L)', jsonb_build_array(jsonb_build_object('asin', pg_temp.a(2), 'start_date', t - 15, 'end_date', t + 5), jsonb_build_object('asin', pg_temp.a(2), 'start_date', t - 1, 'end_date', t), jsonb_build_object('asin', null, 'start_date', t, 'end_date', t)));
  r := pg_temp.run(lead, q);
  perform pg_temp.ok((r ->> 'first')::timestamptz <= now(), 'the first read: ' || r::text);
  perform pg_temp.ok(jsonb_array_length(r -> 'reads') = 3 and r -> 'daily' = jsonb_build_array(jsonb_build_array(pg_temp.a(2), t - 1, 29.99, 5000)), 'its days, each once: ' || r::text);
  x := jsonb_path_query_first(r -> 'reads', 'strict $[*] ? (@[2] == true)');
  perform pg_temp.ok((x ->> 1)::timestamptz = now() and (x ->> 3)::timestamptz = '2027-01-07 13:00+00' and x -> 4 = '29' and x -> 5 = '"LIMITED_TIME_DEAL"' and x -> 6 = '"Limited time deal"' and x -> 7 = 'null' and x -> 8 = '5' and x -> 9 = '4321', 'the read: ' || x::text);
  perform pg_temp.ok((jsonb_path_query_first(r -> 'reads', 'strict $[*] ? (@[4] == 31)') ->> 1)::timestamptz = now() - interval '3 days', 'a row of before the badge: when it was loaded');
  perform pg_temp.ok(jsonb_path_query_first(r -> 'reads', 'strict $[*] ? (@[4] == 32)') -> 1 = 'null', 'loaded on another day: no time');
  -- E07-REQ-78: who. A guest reads in a read only transaction (supabase_guest.sql), which this is not: "stable" is what gives them one through the API
  perform pg_temp.ok(pg_temp.run('zb.view@yes4all.com', q) = r, 'a viewer reads the same');
  perform pg_temp.ok(pg_temp.run('anon', q) = '"42501"', 'not signed in: refused');
  perform pg_temp.ok(pg_temp.run('nobody@example.com', q) = '{"first":null,"reads":[],"daily":[]}', 'a stranger gets nothing');
  perform pg_temp.ok((select provolatile = 's' and not prosecdef from pg_proc where proname = 'deal_amazon'), 'stable: it cannot write, and runs with the rights of the caller');
  foreach who in array array[lead, 'zb.view@yes4all.com', 'anon'] loop
    foreach q in array array['select upsert_keepa_api(''[]'')', 'select to_jsonb(d) from keepa_asins_due(1) d', 'select to_jsonb(d) from keepa_deal_asins() d', format('insert into keepa_master_daily (asin, day) values (%L, %L) returning to_jsonb(asin)', pg_temp.a(12), t)] loop
      perform pg_temp.ok(pg_temp.run(who, q) = '"42501"', who || ' refused: ' || q);
    end loop;
    perform pg_temp.run(who, format('with u as (update keepa_master_daily set badge_text = ''x'' where asin = %L returning 1) select to_jsonb(count(*)) from u', pg_temp.a(2)));
  end loop;
  perform pg_temp.ok(not exists (select 1 from keepa_master_daily where badge_text = 'x'), 'nobody but the job changes a read');
  perform pg_temp.ok(pg_temp.run('zb.view@yes4all.com', format('select to_jsonb(count(*)) from keepa_deal_reads where asin = %L', pg_temp.a(2))) = '1' and pg_temp.run('nobody@example.com', 'select to_jsonb(count(*)) from keepa_deal_reads') = '0'
    and pg_temp.run('anon', 'select to_jsonb(count(*)) from keepa_deal_reads') = '"42501"' and pg_temp.run(lead, format('insert into keepa_deal_reads (asin, keepa_last_update, read_at) values (%L, now(), now()) returning to_jsonb(asin)', pg_temp.a(2))) = '"42501"', 'the reads of a deal: members read, nobody writes');

  -- about every 2 hours while the deal runs: 2, 6, 9 run; 3 begins in 7 days, 1 has no deal
  drop table pg_temp._k; perform upsert_keepa_api(jsonb_build_array(jsonb_build_object('asin', pg_temp.a(9), 'badge_read', true, 'keepa_last_update', '2027-01-07T13:00:00')));
  perform pg_temp.ok((select string_agg(right(asin, 2), ',' order by asin) from keepa_deal_reads where asin like 'B0ZBTEST%') = '02,09', 'stored: of deals that run, with an answer');
  update keepa_master set run_time = (now() at time zone 'UTC') - interval '114 minutes' where asin like 'B0ZBTEST%';
  -- not in the first two hours of a Vietnamese day: 114 minutes ago was yesterday then, and all are due anyway
  if (now() at time zone 'Asia/Ho_Chi_Minh')::time > '02:00' then
    perform pg_temp.ok(pg_temp.due() = '', 'not before two hours: ' || pg_temp.due());
    update keepa_master set run_time = (now() at time zone 'UTC') - interval '116 minutes' where asin like 'B0ZBTEST%';
    perform pg_temp.ok(pg_temp.due() = '02,06,09', 'two hours later those whose deal runs: ' || pg_temp.due());
  end if;
  -- the badge goes. The same look of Keepa again is no second read; the next look is
  q := format('select deal_amazon(%L)', jsonb_build_array(jsonb_build_object('asin', pg_temp.a(2), 'start_date', t - 1, 'end_date', t)));
  foreach who in array array['15:00', '15:00', '17:00'] loop
    drop table pg_temp._k; perform upsert_keepa_api(jsonb_build_array(jsonb_build_object('asin', pg_temp.a(2), 'buybox_current', 33, 'badge_read', true, 'keepa_last_update', '2027-01-07T' || who || ':00')));
    r := pg_temp.run(lead, q); x := jsonb_path_query_array(r -> 'reads', 'strict $[*] ? (@[2] == true)');
    perform pg_temp.ok(jsonb_array_length(x) = 2 and (select count(*) from jsonb_array_elements(x) e where e -> 5 = 'null') = case who when '15:00' then 1 else 2 end, 'reads after ' || who || ': ' || x::text);
  end loop;
  perform pg_temp.ok((select count(*) from keepa_deal_reads where asin = pg_temp.a(2)) = 3, 'one row for each look');
  -- no answer later in the day: the day keeps what it had, and the ASIN is not asked for at once again
  update keepa_master set run_time = (now() at time zone 'UTC') - interval '116 minutes' where asin = pg_temp.a(2);
  drop table pg_temp._k; perform upsert_keepa_api(jsonb_build_array(jsonb_build_object('asin', pg_temp.a(2), 'badge_read', true)));
  perform pg_temp.ok((select buybox_current = 33 and keepa_last_update = timestamp '2027-01-07 17:00' from keepa_master_daily where asin = pg_temp.a(2) and day = vn) and (select buybox_current = 33 and run_time = now() at time zone 'UTC' from keepa_master where asin = pg_temp.a(2))
    and pg_temp.run(lead, q) = r, 'no answer changes nothing but the time');
  update keepa_deal_reads set read_at = now() - interval '61 days' where asin = pg_temp.a(9);
  drop table pg_temp._k; perform upsert_keepa_api('[]'); perform pg_temp.ok(not exists (select 1 from keepa_deal_reads where asin = pg_temp.a(9)), 'gone after 60 days');
  perform pg_temp.ok(pg_temp.alerts() = was, 'the alerts of the home page: still as before');
end $$;
rollback;
select 'all checks passed' result;
