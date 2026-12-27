-- Prototype-only RLS: the public anon key can read/write demo data.
-- Do not use these permissive policies for production or real borrower PII.
-- Enable Realtime replication for public.cases, public.audit_logs, and
-- public.payment_events in Database > Publications (supabase_realtime).

create table if not exists public.cases (
  id text primary key,
  account_id text not null unique,
  borrower_name text not null,
  masked_phone text not null default '',
  product text not null default 'Personal Loan',
  amount_due numeric(14, 2) not null default 0,
  dpd integer not null default 0,
  missed_emis integer not null default 0,
  language text not null default 'English',
  pin_code text not null default '',
  city text not null default '',
  state text not null default '',
  risk_score integer not null default 0,
  risk_factors jsonb not null default '[]'::jsonb,
  sentiment text not null default 'Neutral',
  reason text,
  channel text not null default 'Digital Self-Cure',
  assigned_agent text not null default 'Digital',
  defaulted boolean not null default false,
  status text not null default 'Open',
  broken_ptps integer not null default 0,
  nudge_count integer not null default 0,
  payment_status text not null default 'Not paid',
  last_contact_at timestamptz,
  contact_outcomes jsonb not null default '[]'::jsonb,
  note_sentiment text,
  next_action text,
  ptps jsonb not null default '[]'::jsonb,
  disputes jsonb not null default '[]'::jsonb,
  nudges jsonb not null default '[]'::jsonb,
  calls jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.borrower_notes (
  id text primary key,
  case_id text not null references public.cases(id) on delete cascade,
  author_role text not null,
  language text not null,
  transcript text not null,
  sentiment text not null,
  reason text,
  promised_date date,
  created_at timestamptz not null default now()
);

create table if not exists public.visit_logs (
  id text primary key,
  case_id text not null references public.cases(id) on delete cascade,
  agent_name text not null,
  lat double precision not null,
  lng double precision not null,
  is_mock_gps boolean not null default false,
  synced_from_offline boolean not null default false,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.payment_events (
  id text primary key,
  case_id text not null references public.cases(id) on delete cascade,
  amount numeric(14, 2) not null,
  method text not null,
  gateway_ref text,
  status text not null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id text primary key,
  agent text not null,
  case_id text references public.cases(id) on delete set null,
  tool text not null,
  status text not null,
  reasoning text not null default '',
  guardrail text not null default '',
  delta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.system_rules (
  id text primary key default 'default',
  default_emi_threshold integer not null default 3,
  quiet_hours_start time not null default '20:00',
  quiet_hours_end time not null default '08:00',
  max_nudges_24h integer not null default 2,
  updated_at timestamptz not null default now()
);

create index if not exists borrower_notes_case_created_idx on public.borrower_notes(case_id, created_at);
create index if not exists visit_logs_case_created_idx on public.visit_logs(case_id, created_at);
create index if not exists payment_events_case_created_idx on public.payment_events(case_id, created_at);
create index if not exists audit_logs_created_idx on public.audit_logs(created_at desc);

alter table public.cases enable row level security;
alter table public.borrower_notes enable row level security;
alter table public.visit_logs enable row level security;
alter table public.payment_events enable row level security;
alter table public.audit_logs enable row level security;
alter table public.system_rules enable row level security;

drop policy if exists "prototype cases anon access" on public.cases;
create policy "prototype cases anon access" on public.cases for all to anon using (true) with check (true);
drop policy if exists "prototype notes anon access" on public.borrower_notes;
create policy "prototype notes anon access" on public.borrower_notes for all to anon using (true) with check (true);
drop policy if exists "prototype visits anon access" on public.visit_logs;
create policy "prototype visits anon access" on public.visit_logs for all to anon using (true) with check (true);
drop policy if exists "prototype payments anon access" on public.payment_events;
create policy "prototype payments anon access" on public.payment_events for all to anon using (true) with check (true);
drop policy if exists "prototype rules anon access" on public.system_rules;
create policy "prototype rules anon access" on public.system_rules for all to anon using (true) with check (true);

drop policy if exists "prototype audit select" on public.audit_logs;
create policy "prototype audit select" on public.audit_logs for select to anon using (true);
drop policy if exists "prototype audit insert" on public.audit_logs;
create policy "prototype audit insert" on public.audit_logs for insert to anon with check (true);

create or replace function public.prevent_audit_log_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'audit_logs is append-only';
end;
$$;

create or replace function public.prevent_payment_confirmation_regression()
returns trigger language plpgsql as $$
begin
  if old.status = 'Confirmed' then
    new.status := 'Confirmed';
    new.gateway_ref := coalesce(old.gateway_ref, new.gateway_ref);
  end if;
  return new;
end;
$$;

create or replace function public.close_case_after_payment_confirmation()
returns trigger language plpgsql as $$
begin
  if new.status = 'Confirmed' then
    update public.cases
      set payment_status = 'Confirmed', status = 'Paid', updated_at = now()
      where id = new.case_id;
  end if;
  return new;
end;
$$;

create or replace function public.preserve_confirmed_case_status()
returns trigger language plpgsql as $$
begin
  if old.payment_status = 'Confirmed' then
    new.payment_status := 'Confirmed';
    new.status := 'Paid';
  end if;
  return new;
end;
$$;

drop trigger if exists audit_logs_append_only on public.audit_logs;
create trigger audit_logs_append_only
before update or delete on public.audit_logs
for each row execute function public.prevent_audit_log_mutation();

drop trigger if exists payment_events_no_confirmation_regression on public.payment_events;
create trigger payment_events_no_confirmation_regression
before update on public.payment_events
for each row execute function public.prevent_payment_confirmation_regression();

drop trigger if exists payment_events_confirm_case on public.payment_events;
create trigger payment_events_confirm_case
after insert or update of status on public.payment_events
for each row execute function public.close_case_after_payment_confirmation();

drop trigger if exists cases_preserve_confirmed_payment on public.cases;
create trigger cases_preserve_confirmed_payment
before update on public.cases
for each row execute function public.preserve_confirmed_case_status();

grant select, insert, update, delete on public.cases, public.borrower_notes, public.visit_logs,
  public.payment_events, public.system_rules to anon;
grant select, insert on public.audit_logs to anon;
