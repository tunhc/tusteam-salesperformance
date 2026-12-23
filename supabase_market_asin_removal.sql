-- Remove a mistaken competitor assignment while preserving ASIN-level history.
-- The exclusion prevents a research source or an old seed from restoring it.
begin;

create table if not exists public.market_asin_removals (
  product_line text not null references public.market_lines (product_line) on update cascade on delete cascade,
  asin text not null check (asin ~ '^B0[A-Z0-9]{8}$'),
  removed_at timestamptz not null default now(),
  primary key (product_line, asin)
);

alter table public.market_asin_removals enable row level security;
revoke all on public.market_asin_removals from public, anon, authenticated;
grant select on public.market_asin_removals to authenticated;
drop policy if exists "Members read Market ASIN removals" on public.market_asin_removals;
create policy "Members read Market ASIN removals" on public.market_asin_removals
  for select to authenticated using ((select public.is_member()));

create or replace function public.market_skip_removed_asin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.product_line || '|' || new.asin, 0));
  if new.role = 'competitor' and exists (
    select 1 from public.market_asin_removals r
    where r.product_line = new.product_line and r.asin = new.asin
  ) then
    return null;
  end if;
  return new;
end
$$;

drop trigger if exists market_skip_removed_asin on public.market_asins;
create trigger market_skip_removed_asin before insert on public.market_asins
  for each row execute function public.market_skip_removed_asin();

create or replace function public.market_remove_competitor(p_line text, p_asin text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target_asin text := upper(trim(p_asin));
begin
  perform public.market_need_role(array['manager', 'leader', 'pic']);
  if target_asin is null or target_asin !~ '^B0[A-Z0-9]{8}$' then
    raise exception 'ASIN không hợp lệ.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.market_lines l where l.product_line = p_line and l.active) then
    raise exception 'Product line này không còn hoạt động trong Market.' using errcode = 'P0002';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_line || '|' || target_asin, 0));
  if exists (select 1 from public.skus s where s.asin = target_asin)
    or exists (select 1 from public.market_asins a where a.asin = target_asin and a.role = 'Yes4All')
    or exists (select 1 from public.keepa_prices k where k.asin = target_asin and nullif(btrim(k.sku), '') is not null)
    or exists (select 1 from public.market_asin_weekly w where w.asin = target_asin and w.brand ~* 'yes4all|y4a')
    or exists (select 1 from public.keepa_products k where k.asin = target_asin and k.brand ~* 'yes4all|y4a') then
    raise exception 'ASIN Yes4All không thể xóa bằng thao tác này.' using errcode = '42501';
  end if;
  if exists (select 1 from public.market_asin_removals r where r.product_line = p_line and r.asin = target_asin) then
    return true;
  end if;
  if not exists (select 1 from public.market_asins a where a.product_line = p_line and a.asin = target_asin and a.role = 'competitor')
    and not exists (select 1 from public.market_asin_weekly w where w.category = p_line and w.asin = target_asin)
    and not exists (
      select 1
      from public.market_tables t
      cross join lateral (
        select (header.ordinality - 1)::integer as asin_index
        from jsonb_array_elements_text(
          case when jsonb_typeof(t.columns) = 'array' then t.columns else '[]'::jsonb end
        ) with ordinality as header(label, ordinality)
        where trim(header.label) ~* '^(child asin|asin(\s*\(.*\))?)$'
        order by (trim(header.label) ~* '^child asin$') desc, header.ordinality
        limit 1
      ) col
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(t.rows) = 'array' then t.rows else '[]'::jsonb end
      ) as entry(row_data)
      where t.category = p_line and trim(entry.row_data ->> col.asin_index) = target_asin
    ) then
    raise exception 'Không tìm thấy ASIN trong product line này.' using errcode = 'P0002';
  end if;

  insert into public.market_asin_removals (product_line, asin) values (p_line, target_asin);
  delete from public.market_asins a
  where a.product_line = p_line and a.asin = target_asin and a.role = 'competitor';
  return true;
end
$$;

revoke all on function public.market_skip_removed_asin() from public, anon, authenticated;
revoke all on function public.market_remove_competitor(text, text) from public, anon, authenticated;
grant execute on function public.market_remove_competitor(text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
