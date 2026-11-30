create schema crm_private;
revoke all on schema crm_private from public, anon, authenticated;
create table public.crm_owners (
  owner_id uuid primary key references auth.users(id) on delete restrict,
  singleton boolean not null default true unique check (singleton),
  created_at timestamptz not null default now()
);
create table public.crm_students (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.crm_owners(owner_id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 300),
  status text not null default '',
  module text not null default '',
  section text not null default '',
  pinned_note text not null default '',
  coaching_profile text not null default '',
  next_lesson jsonb check (next_lesson is null or jsonb_typeof(next_lesson) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id,id)
);
create table public.crm_notes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  student_id uuid not null,
  body text not null check (length(btrim(body)) > 0),
  archived boolean not null default false,
  lesson_at timestamptz,
  revision bigint not null default 1 check (revision > 0),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id,student_id) references public.crm_students(owner_id,id) on delete restrict
);
create index crm_notes_student_idx on public.crm_notes(owner_id,student_id,created_at desc);
create table public.crm_settings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() unique references public.crm_owners(owner_id) on delete restrict,
  preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(preferences) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.crm_revisions (
  owner_id uuid not null references public.crm_owners(owner_id) on delete restrict,
  record_type text not null check (record_type in ('crm_students','crm_notes','crm_settings')),
  record_id uuid not null,
  revision bigint not null check (revision > 0),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  recorded_at timestamptz not null default now(),
  primary key(owner_id,record_type,record_id,revision)
);
alter table public.crm_owners enable row level security;
alter table public.crm_students enable row level security;
alter table public.crm_notes enable row level security;
alter table public.crm_settings enable row level security;
alter table public.crm_revisions enable row level security;
revoke all on public.crm_owners,public.crm_students,public.crm_notes,public.crm_settings,public.crm_revisions from public,anon,authenticated;
grant select on public.crm_owners,public.crm_students,public.crm_notes,public.crm_settings,public.crm_revisions to authenticated;
grant insert (id,name,status,module,section,pinned_note,coaching_profile,next_lesson) on public.crm_students to authenticated;
grant update (name,status,module,section,pinned_note,coaching_profile,next_lesson,deleted_at,revision) on public.crm_students to authenticated;
grant insert (id,student_id,body,archived,lesson_at) on public.crm_notes to authenticated;
grant update (body,archived,lesson_at,deleted_at,revision) on public.crm_notes to authenticated;
grant insert (id,preferences) on public.crm_settings to authenticated;
grant update (preferences,revision) on public.crm_settings to authenticated;
create policy owner_read on public.crm_owners for select to authenticated using ((select auth.uid())=owner_id);
do $$
declare t text; p text := '((select auth.uid()) = owner_id and exists (select 1 from public.crm_owners o where o.owner_id = (select auth.uid())))';
begin
  foreach t in array array['crm_students','crm_notes','crm_settings'] loop
    execute format('create policy owner_read on public.%I for select to authenticated using (%s)',t,p);
    execute format('create policy owner_insert on public.%I for insert to authenticated with check (%s)',t,p);
    execute format('create policy owner_update on public.%I for update to authenticated using (%s) with check (%s)',t,p,p);
  end loop;
  execute format('create policy owner_read on public.crm_revisions for select to authenticated using (%s)',p);
end $$;
create function crm_private.check_revision() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
 if tg_op = 'INSERT' then
   if new.revision <> 1 then raise exception 'Initial revision must be 1' using errcode='22023'; end if;
   new.created_at := clock_timestamp(); new.updated_at := new.created_at;
 else
   if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id or new.created_at is distinct from old.created_at then
     raise exception 'Record identity is immutable' using errcode='22023';
   end if;
   if new.revision <> old.revision + 1 then
     raise exception 'Revision conflict: reload before saving' using errcode='40001';
   end if;
   new.updated_at := clock_timestamp();
 end if;
 return new;
end $$;
create function crm_private.capture_revision() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if tg_table_schema <> 'public' or tg_table_name not in ('crm_students','crm_notes','crm_settings') then
   raise exception 'Invalid revision source';
 end if;
 if auth.uid() is not null and auth.uid() <> new.owner_id then raise exception 'Owner mismatch' using errcode='42501'; end if;
 insert into public.crm_revisions(owner_id,record_type,record_id,revision,snapshot)
 values(new.owner_id,tg_table_name,new.id,new.revision,to_jsonb(new));
 return new;
end $$;
revoke all on function crm_private.check_revision(),crm_private.capture_revision() from public,anon,authenticated;
do $$
declare t text;
begin
 foreach t in array array['crm_students','crm_notes','crm_settings'] loop
 execute format('create trigger check_revision before insert or update on public.%I for each row execute function crm_private.check_revision()',t);
 execute format('create trigger capture_revision after insert or update on public.%I for each row execute function crm_private.capture_revision()',t);
 end loop;
end $$;
