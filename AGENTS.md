<!-- Verified 2026-12-25 against 4af8ba9. -->

# tusteam-salesperformance

Yes4All TusTeam sales dashboard and portal: static HTML/JS pages served by GitHub Pages from `main` (repo root), reading and writing a Supabase (Postgres) backend straight from the browser. Supabase Edge Functions (TypeScript) with pg_cron or Power Automate do the scheduled loads; Python scripts turn source exports into SQL for manual loads. BMad planning output goes to `_bmad-output/`.

## Policy

- This repo is public. Never commit the Supabase `service_role` key, `.env`, `*_upsert.sql`, raw Excel/CSV/HTML exports, `team_seed.sql`, team photos, or real SKU-level sales, target or cost figures; the database is the source of truth.
- Use synthetic values in tests and examples, never production numbers (see `supabase/functions/pull-hourly/hourly.test.ts`).
- Apply SQL to production or deploy an Edge Function only when someone asks for it, and state the purpose before running it.
- Never hand-edit the block between the `DARK THEME` markers at the end of `css/dashboard.css`; run `python tools/gen_dark_css.py` after changing light colours in `css/dashboard.css`, `js/market.js`, `js/inventory.js` or `js/v3.js`.
- Never hand-edit `sql/supabase_kb_hub.sql`; run `python tools/build_kb.py` after editing a handbook page, the `#lcData` block of `product-lifecycle.html`, or the glossary / Q&A in `js/portal.js`.
- When adding a block to a dashboard tab, keep every existing column, chart and filter of that tab; list anything that would be removed and ask first.

## Where things are

- Folders: pages (`*.html`) in the root, scripts in `js/`, styles in `css/`, database SQL in `sql/`, Edge Functions in `supabase/functions/`, Python and Node command-line scripts in `tools/`, guides in `docs/`, tests in `tests/`. Below and in the code comments these files are named without their folder.
- Pages stay in the root: their name is their public address (bookmarks, links in the database). `supabase/functions/_shared/*.mjs` stays where it is: the pages and the Edge Functions both load it.
- A path written in a script (`js/…`, `assets/…`) counts from the page, not from the script. `addScript('x.js')` in `v2.js` adds `js/` itself.
- Dashboard pages (`tracking-target.html`, `market.html`, …) share `dashboard.css`, `dash-shell.js`, `dashboard.js`, `v2.js`, `v3.js`; portal pages (`index.html`, `org.html`, `people.html`, `handbooks.html`, `glossary.html`, `qa.html`) share `portal.js` / `portal.css`.
- Changing a dashboard tab's behaviour or data logic: read its `## … tab` section in `README.md` first, and update that section in the same change.
- Adding a table, SQL function, Edge Function or scheduled job: follow the house patterns in `docs/MARKET_INGEST.md` §2.
- Touching login, roles, guest accounts or RLS: follow `docs/LOGIN_SETUP.md` and `sql/supabase_auth.sql`.
- Loading data or changing `tools/ingest.py` / `tools/ingest_v2.py`: see `docs/SETUP_DATABASE.md` and README "v2 setup".
- Power Automate flows into `pull-hourly` or `sku-alerts`: see `docs/AUTOMATION_POWER_AUTOMATE.md`.
- Styles and colours: use the Yes4All brand tokens at the top of `css/dashboard.css` (`--navy`, `--orange`, `--grey`); green / red / amber are status colours only.

## Running and verifying

- Parser tests: `node --test supabase/functions/pull-hourly/hourly.test.ts` (Node 22.18+ runs the `.ts` directly); use node, not deno.
- Pushing to `main` updates the site only; Edge Functions change only with `supabase functions deploy <name>`.
- SQL on production from the CLI: `supabase db query --remote=zlksfonvnxqxdumwlysf -f <file> --yes`; plain `--remote` fails to find the linked project.

## Conventions that differ from defaults

- Files loaded with a hand-numbered `?v=N` (`auth.js`, `portal.js`, `portal.css`, `home.js`, `tip.js`, `ai-chat.js`, `team.js`, `asin-track.js`, `live-race.js`): after editing one, set every `?v=` of that file in every HTML page to one new number above the highest in use (`git grep "portal.css?v="`). Files that dashboard pages load through `DASH_V` need no bump.
- New SQL goes in `sql/supabase_<feature>.sql` that is safe to re-run (`if not exists`, `create or replace`, `drop policy if exists`).
- RLS policies call `(select public.is_member())`, never bare `public.is_member()`; the bare form runs per row and made dashboard queries take seconds (`supabase_perf.sql`).
- The API returns at most 1000 rows per request; anything over a few thousand rows a page needs at once comes from an RPC returning one `jsonb`.

## Known pitfalls

- Keep the empty `.nojekyll` in the root: without it GitHub Pages leaves out every folder that starts with `_`, and the pages load `supabase/functions/_shared/*.mjs` (no uplift formula = no deal can be saved).
- Re-running any older `supabase_*.sql` recreates the open "public …" policies; re-run PART B of `supabase_auth.sql` right after.
- Re-running `supabase_schema_v2.sql` puts back an old `freeze_review_week`; re-run `supabase_target_upload.sql` right after, or locked weeks lose their target record.
- Re-running PART A of `supabase_auth.sql` redefines `is_member()`; re-run `supabase_guest.sql` right after, or guests can no longer sign up or read.
