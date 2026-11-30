create role aptum_backup nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
grant usage on schema public to aptum_backup;
grant select on public.crm_owners,public.crm_students,public.crm_notes,public.crm_settings,public.crm_revisions to aptum_backup;
create policy backup_read on public.crm_owners for select to aptum_backup using (true);
create policy backup_read on public.crm_students for select to aptum_backup using (true);
create policy backup_read on public.crm_notes for select to aptum_backup using (true);
create policy backup_read on public.crm_settings for select to aptum_backup using (true);
create policy backup_read on public.crm_revisions for select to aptum_backup using (true);
