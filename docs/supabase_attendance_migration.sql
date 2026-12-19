-- Migrazione Supabase: Modulo Presenze Dipendenti (Last)
-- Archivio permanente con soft delete (deleted_at) e RLS esplicito.
-- Eseguire nel SQL Editor del progetto Supabase.

create table if not exists public.attendance_employees (
  id text primary key,
  name text not null,
  color text not null default '#38bdf8',
  free_afternoon_weekday integer check (free_afternoon_weekday is null or free_afternoon_weekday between 1 and 5),
  saturday_off_ref_date date,
  standard_day_hours numeric not null default 8,
  standard_overtime_hours numeric not null default 0.5,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Operatore',
  deleted_at timestamptz
);

create index if not exists idx_attendance_employees_active
  on public.attendance_employees (is_active, sort_order)
  where deleted_at is null;

create table if not exists public.attendance_entries (
  id text primary key,
  employee_id text not null references public.attendance_employees(id),
  work_date date not null,
  entry_type text not null check (
    entry_type in (
      'straordinario',
      'ferie',
      'permesso',
      'malattia',
      'pom_libero',
      'pom_lavorato',
      'sab_riposo',
      'sab_lavorato'
    )
  ),
  hours numeric,
  certificate_code text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Operatore',
  deleted_at timestamptz
);

create unique index if not exists idx_attendance_entries_emp_date_active
  on public.attendance_entries (employee_id, work_date)
  where deleted_at is null;

create index if not exists idx_attendance_entries_date
  on public.attendance_entries (work_date)
  where deleted_at is null;

create table if not exists public.attendance_months (
  month_key text primary key,
  status text not null default 'bozza' check (status in ('bozza', 'inviato')),
  sent_at timestamptz,
  sent_to text,
  email_snapshot text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Operatore'
);

create table if not exists public.attendance_settings (
  id text primary key,
  accountant_email text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'Operatore'
);

-- Sicurezza: RLS abilitato su tutte le tabelle e accessi riservati agli utenti autenticati
alter table public.attendance_employees enable row level security;
alter table public.attendance_entries enable row level security;
alter table public.attendance_months enable row level security;
alter table public.attendance_settings enable row level security;

grant select, insert, update on public.attendance_employees to authenticated;
grant select, insert, update on public.attendance_entries to authenticated;
grant select, insert, update on public.attendance_months to authenticated;
grant select, insert, update on public.attendance_settings to authenticated;

create policy "attendance_employees_auth_select" on public.attendance_employees for select to authenticated using (true);
create policy "attendance_employees_auth_insert" on public.attendance_employees for insert to authenticated with check (true);
create policy "attendance_employees_auth_update" on public.attendance_employees for update to authenticated using (true) with check (true);

create policy "attendance_entries_auth_select" on public.attendance_entries for select to authenticated using (true);
create policy "attendance_entries_auth_insert" on public.attendance_entries for insert to authenticated with check (true);
create policy "attendance_entries_auth_update" on public.attendance_entries for update to authenticated using (true) with check (true);

create policy "attendance_months_auth_select" on public.attendance_months for select to authenticated using (true);
create policy "attendance_months_auth_insert" on public.attendance_months for insert to authenticated with check (true);
create policy "attendance_months_auth_update" on public.attendance_months for update to authenticated using (true) with check (true);

create policy "attendance_settings_auth_select" on public.attendance_settings for select to authenticated using (true);
create policy "attendance_settings_auth_insert" on public.attendance_settings for insert to authenticated with check (true);
create policy "attendance_settings_auth_update" on public.attendance_settings for update to authenticated using (true) with check (true);

-- Colonne dedicate Paghe / Presenze nella tabella email_settings (Impostazioni -> Email)
alter table public.email_settings
  add column if not exists payroll_to text not null default '',
  add column if not exists payroll_cc text not null default '';
