-- Tests of supabase_vm_list.sql: who may open a month's list, and which month. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/vm-list.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people and months of 2037.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
-- runs a statement as somebody: 'ok' or the error code and message
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  execute p_sql;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then return sqlstate || ' ' || sqlerrm;   -- the role is back too: set inside the block
end $$;
create function pg_temp.open(p_who text, p_month text) returns text language sql volatile as $$ select pg_temp.try(p_who, format('select open_vm_list(%L)', p_month)) $$;

insert into team_members (username, display_name, pic_name, role) values ('zv.lead', 'Zv Lead', null, 'leader'), ('zv.mgr', 'Zv Mgr', null, 'manager'), ('zv.pic', 'Zv Pic', 'Zv Pic', 'pic'), ('zv.view', 'Zv View', null, 'viewer');
insert into team_members (username, display_name, role, active) values ('zv.gone', 'Zv Gone', 'leader', false);
insert into guest_accounts (email) values ('zv.guest@example.com');

do $$
declare lead text := 'zv.lead@yes4all.com'; who text; q text; this date := date_trunc('month', now() at time zone 'America/Los_Angeles')::date;
begin
  -- E04-REQ-03: nobody but a leader or manager
  foreach who in array array['zv.pic@yes4all.com', 'zv.view@yes4all.com', 'zv.guest@example.com', 'zv.gone@yes4all.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.ok(pg_temp.open(who, '2037-05-01') like '42501%', who || ' cannot open a list');
  end loop;
  perform pg_temp.ok(not exists (select 1 from vm_lists where month >= '2037-01-01'), 'nothing was opened');
  -- E04-REQ-01
  perform pg_temp.ok(pg_temp.open(lead, '2037-05-01') = 'ok', 'a leader opens a month');
  perform pg_temp.ok((select (status, opened_by, opened_by_name) = ('open', lead, 'Zv Lead') from vm_lists where month = '2037-05-01'), 'it is open, with who opened it');
  perform pg_temp.ok(pg_temp.open('zv.mgr@yes4all.com', '2037-06-01') = 'ok', 'a manager too');
  -- E04-REQ-02: once per month, no past month, and it says why
  perform pg_temp.ok(pg_temp.open('zv.mgr@yes4all.com', '2037-05-01') = 'PT409 Tháng 05/2037 đã có danh sách.', 'the same month again');
  perform pg_temp.ok((select opened_by = lead from vm_lists where month = '2037-05-01'), 'and the first one stays');
  perform pg_temp.ok(pg_temp.open(lead, (this - interval '1 month')::date::text) like '22023 Tháng % đã qua%', 'last month');
  perform pg_temp.ok(pg_temp.open(lead, this::text) in ('ok', 'PT409 Tháng ' || to_char(this, 'MM/YYYY') || ' đã có danh sách.'), 'the month in progress');
  foreach q in array array['2037-07-02', 'infinity', '-infinity'] loop perform pg_temp.ok(pg_temp.open(lead, q) like '22023%', 'not a month: ' || q); end loop;
  perform pg_temp.ok(pg_temp.try(lead, 'select open_vm_list(null)') like '22023%', 'no month');
  -- E04-REQ-17: no direct write, not even the leader
  foreach who in array array[lead, 'zv.pic@yes4all.com', 'zv.guest@example.com', 'anon'] loop
    foreach q in array array['insert into vm_lists (month, opened_by) values (''2037-08-01'', ''x'')', 'update vm_lists set opened_by_name = ''x'' where month = ''2037-05-01''', 'delete from vm_lists where month = ''2037-05-01''', 'truncate vm_lists'] loop
      perform pg_temp.ok(pg_temp.try(who, q) like '42501%', who || ' cannot: ' || q);
    end loop;
  end loop;
  -- E04-REQ-16: every member reads (a guest in a read-only request, see the REST check); not signed in: refused; a stranger sees nothing
  foreach who in array array[lead, 'zv.pic@yes4all.com', 'zv.view@yes4all.com'] loop
    perform pg_temp.ok(pg_temp.try(who, 'do $x$ begin if (select count(*) from (select month, status, opened_at, opened_by_name from vm_lists where month >= ''2037-01-01'') x) <> 2 then raise exception ''none''; end if; end $x$') = 'ok', who || ' reads the lists');
    perform pg_temp.ok(pg_temp.try(who, 'select opened_by from vm_lists') like '42501%', 'the email is not readable');
  end loop;
  perform pg_temp.ok(pg_temp.try('anon', 'select month from vm_lists') like '42501%', 'not signed in');
  perform pg_temp.ok(pg_temp.try('nobody@example.com', 'do $x$ begin if exists (select month from vm_lists) then raise exception ''seen''; end if; end $x$') = 'ok', 'a stranger sees no list');
end $$;
rollback;
select 'all checks passed' result;
