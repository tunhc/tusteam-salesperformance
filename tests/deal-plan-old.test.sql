-- Tests of supabase_deal_plan_old.sql: who reads the old plan, that nobody writes it, and that nothing else counts it. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/deal-plan-old.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs and numbers.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
-- runs a statement as somebody: its answer, or the error code and message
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

insert into team_members (username, display_name, pic_name, role) values ('zo.lead', 'Zo Lead', null, 'leader'), ('zo.one', 'Zo One', 'Zo One', 'pic'), ('zo.view', 'Zo View', null, 'viewer');
insert into guest_accounts (email) values ('zo.guest@example.com');
insert into skus (sku, product_name, main_pl, pic, lifecycle) values ('ZO01', 'One', 'Zo Line', 'Zo One', 'Normal');

do $$
declare lead text := 'zo.lead@yes4all.com'; one text := 'zo.one@yes4all.com'; who text; q text; r text; before jsonb;
begin
  before := deal_budget('2037-01-01');
  insert into deal_plan_old (row_no, sku, cells) values (99001, 'ZO01', '{"type":"Best Deal","start_date":"2037-01-05","end_date":"2037-01-15","funding":1.5,"units":100,"cost":150}'), (99002, 'ZO01', '{"type":"Best Deal"}'), (99003, 'ZOXX', '{}');
  -- E03-REQ-48: not in the budget, and a SKU that is only in the old plan counts as unused
  perform pg_temp.ok(deal_budget('2037-01-01') = before, 'the budget is the same');
  perform pg_temp.ok(not sku_used('ZO01'), 'the old plan does not make a SKU used');
  -- E03-REQ-51: who reads (a guest only in the read-only transaction the API opens for a GET, which cannot be set here)
  foreach who in array array[lead, one, 'zo.view@yes4all.com'] loop
    perform pg_temp.ok(pg_temp.try(who, 'select count(*) from deal_plan_old where row_no > 99000') = 'ok 3', who || ' reads');
  end loop;
  perform pg_temp.ok(pg_temp.try('nobody@example.com', 'select count(*) from deal_plan_old') = 'ok 0', 'a stranger sees nothing');
  perform pg_temp.ok(pg_temp.try('anon', 'select count(*) from deal_plan_old') like '42501%', 'not signed in');
  -- E03-REQ-48, 51: nobody writes
  foreach who in array array[lead, one, 'zo.view@yes4all.com', 'zo.guest@example.com', 'anon'] loop
    foreach q in array array['insert into deal_plan_old values (99004, ''ZO01'', ''{}'')', 'update deal_plan_old set sku = ''ZO02'' where row_no = 99001', 'delete from deal_plan_old where row_no = 99001', 'truncate deal_plan_old'] loop
      r := pg_temp.try(who, q); perform pg_temp.ok(r like '42501%', who || ': ' || q || ' got ' || r);
    end loop;
  end loop;
  perform pg_temp.ok((select count(*) from deal_plan_old where row_no > 99000 and sku in ('ZO01', 'ZOXX')) = 3, 'the rows are as they were');
end $$;
rollback;
select 'all checks passed' result;
