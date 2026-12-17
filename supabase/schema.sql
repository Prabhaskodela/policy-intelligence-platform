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

-- Replace the original short synthetic seed set while preserving member uploads.
delete from public.documents where created_by is null and title in (
  'Annual Leave & Time Off Policy','Flexible & Remote Work Standard',
  'Respectful Workplace & Reporting Policy','Benefits & Wellbeing Guide',
  'Parental & Family Leave Guide'
);

-- Fictional portfolio examples. Rule IDs are cited in assistant responses.
insert into public.documents(title, document_type, content, file_size) values
('Annual Leave and Time Off Standard', 'POLICY', 'Policy ID: LEAVE-STD-001. Fictional portfolio example.\n\n### LEAVE-01 — Annual entitlement\nEligible full-time employees receive 20 paid annual leave days per calendar year in this sample. Part-time entitlement is prorated. Applicable signed agreements and local law take precedence.\n\n### LEAVE-02 — Accrual\nAnnual leave accrues monthly at one twelfth of the annual entitlement. Check the People system balance before booking travel.\n\n### LEAVE-03 — Request notice\nSubmit planned leave in the People portal at least five working days before the first day away. Requests longer than ten consecutive working days should be submitted four weeks ahead where practical.\n\n### LEAVE-04 — Approval\nA request is approved only when its People portal status is marked approved. Managers assess coverage and respond with a decision or alternatives.\n\n### LEAVE-05 — Carryover\nUp to five unused days may be carried into the first quarter of the next calendar year. Carried days expire March 31 unless People Operations records an exception.\n\n### LEAVE-06 — Sick absence\nNotify the manager as soon as practical. A medical certificate may be requested after more than three consecutive working days in this sample. Share health details only through confidential approved channels.\n\n### LEAVE-07 — Holidays and partial days\nCompany holidays are recorded separately. Partial-day leave uses the smallest unit supported by the People system and agreed with the manager.\n\n### LEAVE-08 — Separation and exceptions\nPeople Operations calculates balances under applicable agreements and local law. Contact People Operations for urgent leave, balance corrections, or exceptions. This fictional guide does not establish legal entitlements.', 4200),
('Flexible and Remote Work Standard', 'STANDARD', 'Policy ID: WORK-STD-002. Fictional portfolio example.\n\n### WORK-01 — Hybrid schedule\nTeams may work remotely up to three days per week with manager agreement. Teams record normal on-site days for collaboration.\n\n### WORK-02 — Core hours\nSample core collaboration hours are 10:00–15:00 in the employee’s local time zone, Monday through Friday, excluding approved leave and local holidays. Teams may agree to another window for time zones or customer coverage.\n\n### WORK-03 — Availability\nKeep calendars current, attend agreed meetings, and respond during scheduled working hours. Core hours do not extend contracted hours.\n\n### WORK-04 — Work location\nWork from an approved location. Working from another country requires advance People Operations review for employment, tax, privacy, and immigration requirements.\n\n### WORK-05 — Equipment and security\nUse managed equipment, multifactor authentication, and the company VPN where required. Secure devices and report loss promptly. Do not use public shared computers for confidential work.\n\n### WORK-06 — Confidentiality\nChoose a private space for confidential calls and keep sensitive materials away from visitors.\n\n### WORK-07 — Accessibility and review\nDiscuss adjustments confidentially with People Operations. Managers review arrangements when team needs change and document agreed changes. This sample is not a promise of remote-work eligibility.', 3600),
('Respectful Workplace and Reporting Policy', 'POLICY', 'Policy ID: PEOPLE-POL-003. Fictional portfolio example.\n\n### PEOPLE-01 — Conduct\nTreat colleagues, candidates, contractors, and customers with dignity. Harassment, discrimination, bullying, threats, and retaliation are not acceptable in work-related settings.\n\n### PEOPLE-02 — Reporting channels\nRaise concerns with a manager, People Operations, or the confidential reporting channel. Choose a channel that feels safe and appropriate.\n\n### PEOPLE-03 — Manager involved\nIf the concern involves the manager, contact People Operations or the confidential channel directly. No one must report through the person named in the concern.\n\n### PEOPLE-04 — Immediate danger\nContact local emergency services or site security first, then notify People Operations when safe.\n\n### PEOPLE-05 — Acknowledgment and review\nPeople Operations aims to acknowledge reports within two business days in this example. It creates a review plan, may interview relevant people, and records findings through approved procedures.\n\n### PEOPLE-06 — Privacy and non-retaliation\nInformation is shared only with people who need it for a fair review or legal obligation. Retaliation for good-faith reporting or participation is prohibited.\n\n### PEOPLE-07 — Support\nContact People Operations about support or next steps. This fictional example is not legal advice and does not replace local reporting rights.', 3400),
('Benefits and Wellbeing Guide', 'GUIDE', 'Policy ID: BENEFIT-GDE-004. Fictional portfolio example; figures are illustrative only.\n\n### BENEFIT-01 — Governing documents\nPlan documents and individual agreements determine eligibility. Official plan documents control if this guide conflicts.\n\n### BENEFIT-02 — Medical coverage example\nThe fictional sample medical plan begins on the first day of the month after 30 days of employment. Actual dates, dependents, and exclusions belong in plan documents.\n\n### BENEFIT-03 — Enrollment\nReview options during the enrollment window and submit elections through the approved benefits portal. Retain the confirmation.\n\n### BENEFIT-04 — Life events\nContact Total Rewards promptly after marriage, birth, adoption, loss of other coverage, or another qualifying event. Deadlines depend on the applicable plan and location.\n\n### BENEFIT-05 — Retirement example\nThe sample employer match is up to 4% after 90 days. Vesting, limits, and tax treatment are determined by the governing plan and local law.\n\n### BENEFIT-06 — Wellbeing and reimbursement\nThe fictional program includes an employee assistance line and annual learning allowance. Submit itemized receipts and business purpose through the expense system.\n\n### BENEFIT-07 — Privacy and questions\nUse approved confidential channels for health or dependent details. Contact Total Rewards about eligibility, enrollment, or payroll discrepancies. This sample guarantees no benefit.', 3200),
('Parental and Family Leave Guide', 'GUIDE', 'Policy ID: FAMILY-GDE-005. Fictional portfolio example. Entitlements depend on location, law, plan documents, and employment terms.\n\n### FAMILY-01 — Early discussion\nContact People Operations as early as practical about dates, eligibility, forms, and available programs. Share only details needed to plan the request.\n\n### FAMILY-02 — Local entitlement review\nPeople Operations confirms programs that may apply. This guide does not set a leave duration or payment amount.\n\n### FAMILY-03 — Request record\nSubmit known dates in the approved People system. Update the request and notify the manager if dates change.\n\n### FAMILY-04 — Documentation and privacy\nProvide only required documents through the confidential channel. Do not send medical or family records through team chat.\n\n### FAMILY-05 — Coverage planning\nThe manager coordinates handoffs and coverage without disclosing private details to coworkers.\n\n### FAMILY-06 — Benefits and contact\nPeople Operations explains possible effects on pay and benefits. Agree on any necessary administrative contact before leave; routine work requests should not be sent during approved leave without agreement.\n\n### FAMILY-07 — Return and support\nDiscuss expected return timing and requested transition support. Report changes promptly. Retaliation for eligible leave requests is prohibited.', 3000),
('Information Security and Data Handling Standard', 'STANDARD', 'Policy ID: SECURITY-STD-006. Fictional portfolio example.\n\n### SECURITY-01 — Classification\nFollow the data owner’s classification. If none is shown, treat employee, customer, financial, authentication, and unreleased business information as confidential.\n\n### SECURITY-02 — Approved storage\nStore work files only in approved systems. Do not send confidential information to personal email, consumer storage, or unapproved AI services.\n\n### SECURITY-03 — Account protection\nUse unique passwords and multifactor authentication. Never share credentials, codes, recovery keys, or session links.\n\n### SECURITY-04 — Device security\nUse managed devices with updates and endpoint protection enabled. Do not disable controls or install unapproved software.\n\n### SECURITY-05 — Access and sharing\nRequest only access required for duties. Verify recipient, business purpose, and approved channel before external sharing; use the narrowest access needed.\n\n### SECURITY-06 — Retention\nFollow retention schedules and legal holds. Do not delete records subject to an investigation or preservation notice.\n\n### SECURITY-07 — Incident reporting\nImmediately report lost devices, suspicious sign-ins, misdirected messages, malware, or accidental disclosure to the security incident channel. Preserve evidence and do not investigate independently.\n\n### SECURITY-08 — Exceptions\nRequest documented approval with scope, duration, owner, and compensating controls.', 3100),
('Expenses and Business Travel Policy', 'POLICY', 'Policy ID: EXPENSE-POL-007. Fictional portfolio example.\n\n### EXPENSE-01 — Business purpose\nExpenses must be reasonable, necessary for an approved business activity, and supported by evidence. Personal expenses are not reimbursable.\n\n### EXPENSE-02 — Travel approval\nGet manager approval before booking. International travel may require additional safety, immigration, tax, or People Operations review.\n\n### EXPENSE-03 — Booking\nUse the approved booking channel and choose a cost-conscious option consistent with the published travel class and safety needs.\n\n### EXPENSE-04 — Receipts\nSubmit itemized receipts and business purpose. Identify attendees for business meals. If a receipt is unavailable, explain and follow Finance procedures.\n\n### EXPENSE-05 — Deadline\nSubmit claims within 30 days of transaction or trip completion, whichever is later, in this fictional example.\n\n### EXPENSE-06 — Approval and cards\nEmployees cannot approve their own claims. Report lost corporate cards immediately and reconcile statements by the due date.\n\n### EXPENSE-07 — Processing\nFinance processes complete approved claims on the published cycle. Missing evidence may delay payment. Contact Finance about exceptions or tax questions.', 2800),
('Performance and Development Framework', 'STANDARD', 'Policy ID: PEOPLE-STD-008. Fictional portfolio example. This process does not promise promotion, compensation, or continued employment.\n\n### PERF-01 — Goals\nEmployee and manager agree on measurable goals at the start of each review period, aligned with role scope and business priorities.\n\n### PERF-02 — Feedback\nManagers give timely feedback with specific examples and allow the employee to respond.\n\n### PERF-03 — Formal review\nThe sample cycle includes a mid-year conversation and an annual written review recorded in the approved HR system.\n\n### PERF-04 — Evidence and calibration\nAssess results against role expectations using relevant work evidence. Avoid rumor, protected characteristics, or unrelated personal circumstances. Calibration supports consistency but does not replace an explanation.\n\n### PERF-05 — Development\nAgree on practical skills, learning actions, and support; review progress during check-ins.\n\n### PERF-06 — Disagreement\nEmployees may add written comments or request a People Operations follow-up. Acknowledging receipt does not imply agreement.\n\n### PERF-07 — Concerns and decisions\nManagers explain performance concerns, expected improvement, support, and review dates. Promotion and compensation follow separate approval processes.', 2900),
('Recruitment and Equal Opportunity Standard', 'STANDARD', 'Policy ID: TALENT-STD-009. Fictional portfolio example.\n\n### TALENT-01 — Role approval\nRecruiting begins after role, budget, level, and hiring manager are approved.\n\n### TALENT-02 — Job-related criteria\nDocument selection criteria before interviews and apply them consistently. Criteria relate to role responsibilities, skills, and experience.\n\n### TALENT-03 — Fair access\nProvide reasonable interview accommodations. Candidates need not disclose unnecessary medical details to the panel.\n\n### TALENT-04 — Structured interviews\nUse approved role-related questions. Interviewers submit independent feedback before group discussion.\n\n### TALENT-05 — Candidate privacy\nCollect only recruitment-related information in approved systems. Share it only with authorized reviewers.\n\n### TALENT-06 — Conflicts and checks\nDisclose relationships that could affect impartiality. Conduct references or checks only with authorization and in line with local requirements.\n\n### TALENT-07 — Decisions and offers\nRecord factual job-related reasons. Issue written offers only after compensation and budget approvals; verbal discussion is not a final offer.\n\n### TALENT-08 — Concerns\nCandidates or employees may raise concerns with Talent Acquisition or People Operations. Retaliation for good-faith reports is prohibited.', 2700),
('Records and Privacy Standard', 'STANDARD', 'Policy ID: PRIVACY-STD-010. Fictional portfolio example; this is not a privacy notice or legal statement.\n\n### PRIVACY-01 — Purpose limitation\nUse personal information only for a documented business purpose and approved process.\n\n### PRIVACY-02 — Minimization\nRequest only information needed. Avoid copying identity, health, or financial details into general-purpose notes or chat.\n\n### PRIVACY-03 — Access\nAccess records only when required for assigned duties. Do not browse colleague records out of curiosity or share credentials.\n\n### PRIVACY-04 — Approved systems\nStore personal records in approved HR, finance, or case systems, not personal devices or consumer cloud accounts.\n\n### PRIVACY-05 — Sharing\nVerify recipient, purpose, minimum necessary fields, and approved transfer method before sharing.\n\n### PRIVACY-06 — Requests and retention\nForward access, correction, or deletion requests to the Privacy Office. Follow retention schedules and legal holds; do not remove held records.\n\n### PRIVACY-07 — Incident and vendors\nReport suspected loss or unauthorized access immediately. Use approved vendors and agreements before external disclosure.\n\n### PRIVACY-08 — Escalation\nContact the Privacy Office when authority, purpose, or retention is unclear.', 2600)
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

