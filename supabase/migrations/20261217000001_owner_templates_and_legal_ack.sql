-- Owner-written document templates and the owner's acceptance of responsibility.
--
-- SkipPM ships no sample leases or notices. Owners write (or draft with Skip,
-- the AI assistant) their own templates of any kind, and before they first use
-- templates or the AI writer they accept, by a logged checkbox, that the
-- documents are theirs alone and are not legal advice.

alter table public.lease_templates
  add column category text not null default 'lease'
    check (category in ('lease', 'renewal', 'addendum', 'termination', 'notice', 'rent', 'move_in_out', 'other')),
  add column description text check (description is null or length(description) <= 300),
  add column ai_assisted boolean not null default false,
  add column updated_at timestamptz not null default now();

-- One row each time a person accepts a version of a legal acknowledgment.
-- Append-only: no update or delete for app users, so it stands as a record.
create table public.legal_acknowledgments (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid(),
  workspace_id  uuid references public.workspaces (id) on delete set null,
  kind          text not null check (kind in ('owner_documents')),
  version       text not null check (length(trim(version)) > 0),
  statement     text not null check (length(trim(statement)) > 0),
  user_agent    text,
  ip_address    text,
  accepted_at   timestamptz not null default now(),
  unique (user_id, kind, version)
);

alter table public.legal_acknowledgments enable row level security;
create policy legal_ack_select on public.legal_acknowledgments for select to authenticated
  using (user_id = auth.uid());
create policy legal_ack_insert on public.legal_acknowledgments for insert to authenticated
  with check (user_id = auth.uid() and (workspace_id is null or private.is_workspace_member(workspace_id)));
grant select, insert on public.legal_acknowledgments to authenticated;
grant select, insert, update, delete on public.legal_acknowledgments to service_role;
