-- Classify ASINs (Market tab) saved in Supabase, shared by the whole team. Until now the drawer kept the
-- spec configuration of a line and the specs set by hand on each ASIN in the browser (localStorage), so
-- nobody else saw them. They now go to the columns supabase_market_ingest.sql already has:
--   market_lines.spec_schema   the line's specs {"specs": [...], "main": "...", "sub": "..."}; null = derived by the tab
--   market_asins.specs         specs set by hand on one ASIN of a line; a key set to null = cleared on purpose
-- (with updated_by / specs_by and the time of the last change).
--
-- Two functions, for PIC, leader and manager (market_need_role, the same roles as the other Market edits):
--   market_patch_specs   sets / removes some keys on one or more ASINs of a line in one statement, so two
--                        people editing different specs of the same ASIN do not overwrite each other
--   market_save_schema   replaces the line's spec configuration (null = back to the derived one); a renamed
--                        spec keeps the values already set by hand
-- market_set_specs / market_set_line stay as they are (market_set_line is leader / manager and also
-- switches a line on or off).
--
-- Needs supabase_market_ingest.sql. Safe to run again.
begin;

create or replace function public.market_patch_specs(p_line text, p_asins text[], p_set jsonb default '{}'::jsonb,
                                                     p_unset text[] default '{}'::text[], p_clear boolean default false)
returns setof public.market_asins language plpgsql security definer set search_path = '' as $$
declare who text := public.market_need_role(array['manager', 'leader', 'pic']);
begin
  if p_set is null or jsonb_typeof(p_set) <> 'object' then
    raise exception 'Specs phải là một object.' using errcode = '22023';
  end if;
  -- a value is one choice (text), several (array of text) or null (cleared on purpose)
  if exists (select 1 from jsonb_each(p_set) e
             where jsonb_typeof(e.value) not in ('string', 'null', 'array')
                or (jsonb_typeof(e.value) = 'array' and exists (select 1 from jsonb_array_elements(e.value) x where jsonb_typeof(x) <> 'string'))) then
    raise exception 'Giá trị spec phải là chữ, danh sách chữ hoặc null.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.market_lines l where l.product_line = p_line) then
    raise exception 'Chưa có product line %.', p_line using errcode = 'P0002';
  end if;
  if coalesce(cardinality(p_asins), 0) = 0 then return; end if;
  return query
  with u as (
    update public.market_asins a
       set specs = case when p_clear then '{}'::jsonb else a.specs - coalesce(p_unset, '{}'::text[]) end || p_set,
           specs_by = who, specs_at = now()
     where a.product_line = p_line
       and a.asin = any (select upper(btrim(x)) from unnest(p_asins) x)
    returning a.*)
  select * from u;
end $$;

create or replace function public.market_save_schema(p_line text, p_schema jsonb, p_renames jsonb default '{}'::jsonb)
returns public.market_lines language plpgsql security definer set search_path = '' as $$
declare who text := public.market_need_role(array['manager', 'leader', 'pic']); r public.market_lines; ren jsonb;
begin
  if p_schema is not null and (jsonb_typeof(p_schema) <> 'object' or coalesce(jsonb_typeof(p_schema -> 'specs'), '') <> 'array') then
    raise exception 'Cấu hình spec cần có mảng "specs".' using errcode = '22023';
  end if;
  if p_renames is not null and jsonb_typeof(p_renames) <> 'object' then
    raise exception 'Danh sách đổi tên spec phải là một object.' using errcode = '22023';
  end if;
  update public.market_lines set spec_schema = p_schema, updated_by = who, updated_at = now()
   where product_line = p_line returning * into r;
  if r.product_line is null then raise exception 'Chưa có product line %.', p_line using errcode = 'P0002'; end if;
  -- {"old name": "new name"}: move the values set by hand, in one pass so swapped names do not collide
  -- (renamed keys come last, so a renamed spec wins over one that already had the new name)
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into ren
    from jsonb_each_text(coalesce(p_renames, '{}'::jsonb)) e where nullif(btrim(e.value), '') is not null and e.value <> e.key;
  if ren <> '{}'::jsonb then
    update public.market_asins a
       set specs = (select coalesce(jsonb_object_agg(coalesce(ren ->> s.key, s.key), s.value order by ren ? s.key), '{}'::jsonb) from jsonb_each(a.specs) s)
     where a.product_line = p_line and exists (select 1 from jsonb_object_keys(a.specs) k where ren ? k);
  end if;
  return r;
end $$;

do $$
declare f text;
begin
  foreach f in array array['market_patch_specs(text, text[], jsonb, text[], boolean)', 'market_save_schema(text, jsonb, jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

commit;
