create table public.crm_drafts (
 id uuid primary key,
 owner_id uuid not null default auth.uid(),
 body text not null default '',
 note_id uuid not null,
 lesson_at timestamptz not null,
 revision bigint not null default 1 check (revision>0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(owner_id,id) references public.crm_students(owner_id,id) on delete restrict
);
alter table public.crm_drafts enable row level security;
revoke all on public.crm_drafts from public,anon,authenticated,aptum_backup;
grant select on public.crm_drafts to authenticated,aptum_backup;
grant insert(id,body,note_id,lesson_at) on public.crm_drafts to authenticated;
grant update(body,note_id,lesson_at,revision) on public.crm_drafts to authenticated;
create policy owner_read on public.crm_drafts for select to authenticated using ((select auth.uid())=owner_id and exists(select 1 from public.crm_owners o where o.owner_id=(select auth.uid())));
create policy owner_insert on public.crm_drafts for insert to authenticated with check ((select auth.uid())=owner_id and exists(select 1 from public.crm_students s where s.owner_id=(select auth.uid()) and s.id=crm_drafts.id and s.deleted_at is null));
create policy owner_update on public.crm_drafts for update to authenticated using ((select auth.uid())=owner_id and exists(select 1 from public.crm_students s where s.owner_id=(select auth.uid()) and s.id=crm_drafts.id and s.deleted_at is null)) with check ((select auth.uid())=owner_id and exists(select 1 from public.crm_students s where s.owner_id=(select auth.uid()) and s.id=crm_drafts.id and s.deleted_at is null));
create policy backup_read on public.crm_drafts for select to aptum_backup using (true);
create trigger check_revision before insert or update on public.crm_drafts for each row execute function crm_private.check_revision();
