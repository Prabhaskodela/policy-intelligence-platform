-- Policy Intelligence Platform: paste into Supabase SQL Editor and run once.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Team member',
  role text not null check (role in ('owner', 'collaborator')) default 'collaborator',
  created_at timestamptz not null default now()
);

create or replace function public.create_policy_platform_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
declare assigned_role text;
begin
  perform pg_advisory_xact_lock(hashtext('policy_intelligence_single_owner'));
  if not exists (select 1 from public.profiles where role = 'owner') then
    assigned_role := 'owner';
  else
    assigned_role := 'collaborator';
  end if;
  insert into public.profiles(id, display_name, role)
  values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1), 'Team member'), assigned_role)
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.create_policy_platform_profile() from public, anon, authenticated;

drop trigger if exists policy_platform_profile_after_signup on auth.users;
create trigger policy_platform_profile_after_signup after insert on auth.users
for each row execute procedure public.create_policy_platform_profile();

-- Backfill users who signed up before this schema or trigger was installed.
with ranked_users as (
  select u.id,
    coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), split_part(u.email, '@', 1), 'Team member') as display_name,
    row_number() over (order by u.created_at, u.id) as account_order
  from auth.users u
)
insert into public.profiles(id, display_name, role)
select u.id, u.display_name,
  case when u.account_order = 1 and not exists (select 1 from public.profiles where role = 'owner')
    then 'owner' else 'collaborator' end
from ranked_users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- Preserve the original first-account owner rule if old profiles exist without an owner.
update public.profiles p
set role = 'owner'
where p.id = (select u.id from auth.users u order by u.created_at, u.id limit 1)
  and not exists (select 1 from public.profiles where role = 'owner');

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  document_type text not null default 'POLICY',
  content text not null,
  storage_path text,
  file_size bigint not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists documents_seed_title_unique
  on public.documents(title) where created_by is null;
create index if not exists documents_policy_search_idx
  on public.documents using gin (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, '')));

create or replace function public.search_policy_documents(search_query text, result_limit integer default 8)
returns table (id uuid, title text, content text, rank real)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.title, d.content,
    ts_rank_cd(to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.content, '')),
      websearch_to_tsquery('english', search_query)) as rank
  from public.documents d
  where to_tsvector('english', coalesce(d.title, '') || ' ' || coalesce(d.content, ''))
    @@ websearch_to_tsquery('english', search_query)
  order by rank desc
  limit least(greatest(result_limit, 1), 8);
$$;
revoke all on function public.search_policy_documents(text, integer) from public, anon;
grant execute on function public.search_policy_documents(text, integer) to authenticated;

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  sources jsonb not null default '[]'::jsonb,
  answer_mode text check (answer_mode in ('ai', 'retrieval')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.documents enable row level security;
alter table public.chat_messages enable row level security;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.documents to authenticated;
grant select, insert, delete on public.chat_messages to authenticated;

drop policy if exists "Members can read profiles" on public.profiles;
create policy "Members can read profiles" on public.profiles for select to authenticated using (true);
drop policy if exists "Members can read policy documents" on public.documents;
create policy "Members can read policy documents" on public.documents for select to authenticated using (true);
drop policy if exists "Members can add policy documents" on public.documents;
create policy "Members can add policy documents" on public.documents for insert to authenticated with check ((select auth.uid()) = created_by);
drop policy if exists "Owners can update policy documents" on public.documents;
create policy "Owners can update policy documents" on public.documents for update to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'owner')) with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'owner'));
drop policy if exists "Owners can remove policy documents" on public.documents;
create policy "Owners can remove policy documents" on public.documents for delete to authenticated using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'owner'));

drop policy if exists "Members can read own conversations" on public.chat_messages;
create policy "Members can read own conversations" on public.chat_messages for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Members can add to own conversations" on public.chat_messages;
create policy "Members can add to own conversations" on public.chat_messages for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Members can clear own conversations" on public.chat_messages;
create policy "Members can clear own conversations" on public.chat_messages for delete to authenticated using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('policy-documents', 'policy-documents', false, 4194304, array['application/pdf','text/plain','text/markdown'])
on conflict (id) do update set public = false, file_size_limit = 4194304, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Members can read policy files" on storage.objects;
create policy "Members can read policy files" on storage.objects for select to authenticated using (bucket_id = 'policy-documents');
drop policy if exists "Members can upload policy files" on storage.objects;
create policy "Members can upload policy files" on storage.objects for insert to authenticated with check (bucket_id = 'policy-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Owners can delete policy files" on storage.objects;
create policy "Owners can delete policy files" on storage.objects for delete to authenticated using (bucket_id = 'policy-documents' and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'owner'));

-- Synthetic example content for the demo workspace (not real company policy).
insert into public.documents(title, document_type, content, file_size) values
('Annual Leave & Time Off Policy', 'POLICY', 'Purpose: This synthetic sample explains annual leave and time away from work. Eligibility: Full-time employees receive 20 days of paid annual leave per calendar year, accrued monthly. Part-time entitlement is prorated. Request process: Submit leave through the People portal at least five working days before the first day away. Manager approval is required before travel is booked. Carryover: Up to five unused days may carry into the first quarter of the next calendar year; unused carried days expire on March 31. Sick leave: Employees receive 10 paid sick days per calendar year. Notify your manager as soon as practical. A medical certificate may be requested for absences longer than three consecutive working days. These terms are fictional sample data for this portfolio project.', 12400),
('Flexible & Remote Work Standard', 'STANDARD', 'Purpose: This synthetic sample describes a flexible-work arrangement. Hybrid schedule: Teams may work remotely up to three days per week with manager agreement. Core collaboration hours are 10:00 to 15:00 in the employee’s local time zone. Availability: Keep your calendar current and respond during agreed working hours. Equipment: Company equipment is for work use and must be kept secure. Fully remote requests: Discuss the arrangement with your manager and People Operations before changing your work location. This is fictional sample data, not actual company policy.', 9800),
('Respectful Workplace & Reporting Policy', 'POLICY', 'Our sample commitment: Everyone should experience a respectful, inclusive, and professional workplace. Reporting: Raise a concern with your manager, People Operations, or the confidential reporting channel. If the concern involves your manager, contact People Operations directly. Review: People Operations will acknowledge the report within two business days and review it as promptly as possible. Privacy: Information will be shared only with people who need it to review the concern. Retaliation: Retaliation against anyone raising a concern in good faith is prohibited. This synthetic sample is not legal or HR advice.', 10500),
('Benefits & Wellbeing Guide', 'GUIDE', 'Health coverage: In this sample, medical coverage starts on the first day of the month after 30 days of employment. Retirement plan: The sample employer match is 4% after 90 days of employment. Enrollment: Review plan options during the new-hire enrollment window and contact People Operations for dependent eligibility and life-event enrollment. Wellbeing: The sample program includes an employee assistance line and annual learning allowance. These benefit details are fictional portfolio examples and do not describe a real employer.', 8900),
('Parental & Family Leave Guide', 'GUIDE', 'This fictional sample guide explains how to begin a family-leave request. Contact People Operations as early as practical to discuss leave dates, eligibility, required documentation, and a transition plan. Managers should coordinate coverage while protecting the employee’s privacy. Statutory and company benefits can vary by location; consult the actual plan documents and qualified local guidance before making decisions. The sample does not define or guarantee any real benefit.', 7600)
on conflict do nothing;

alter table public.documents replica identity full;
alter table public.profiles replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.documents;
exception when duplicate_object or undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.chat_messages;
exception when duplicate_object or undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.profiles;
exception when duplicate_object or undefined_object then null;
end $$;
