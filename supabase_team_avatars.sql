-- Team photos (Team tab, Org Chart, avatars). Safe to run again.
--
-- Why a bucket: the repo and the Pages site are public, so the photos of colleagues must not be files in the
-- repo. They live in a PRIVATE bucket; the pages ask for short-lived signed URLs after login (auth.js →
-- ttLoadPhotos), so only a signed-in team member / guest can see them.
--
-- Objects: <id>.jpg with id = nhu, nhi, thu, khang, qa, an (square, face in the upper middle, ~360 px).
-- Upload (service role, from the CLI):  supabase storage cp --remote=<ref> assets/team/nhu.jpg ss:///team-avatars/nhu.jpg
-- Clients can only READ: there is no insert / update / delete policy.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('team-avatars', 'team-avatars', false, 524288, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists team_avatars_read on storage.objects;
create policy team_avatars_read on storage.objects
  for select to authenticated
  using (bucket_id = 'team-avatars' and (select is_member()));
