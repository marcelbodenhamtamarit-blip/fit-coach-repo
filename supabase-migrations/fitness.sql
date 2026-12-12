-- MVP Fitness (privado, una sola cuenta vía gate por email en la UI):
-- comidas habituales estimadas sin pesar, registro diario de peso/pasos/
-- deporte y entradas de comida. Mismo patrón RLS que el resto de la app:
-- cada fila solo es visible/editable por su dueño (auth.uid()).
--
-- Seguro de ejecutar varias veces (if not exists / drop policy if exists).
-- Ejecutar una vez en el SQL editor de Supabase. Hasta entonces la
-- pestaña Fitness funciona en modo local (localStorage) y avisa de ello.

-- Botones de comidas habituales con kcal/proteína estimadas y editables.
create table if not exists fitness_presets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  kcal numeric not null check (kcal >= 0),
  protein numeric not null default 0 check (protein >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Una fila por día: peso de la mañana, pasos, deporte y kcal quemadas
-- (manual en el MVP; Intervals.icu/Garmin puede rellenar pasos/deporte
-- más adelante sin cambiar el esquema).
create table if not exists fitness_days (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  weight_kg numeric check (weight_kg is null or weight_kg > 0),
  steps integer check (steps is null or steps >= 0),
  sport text,
  burned_kcal numeric check (burned_kcal is null or burned_kcal >= 0),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

-- Comidas registradas en un día (desde un preset o manuales, estimadas).
create table if not exists fitness_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  name text not null,
  kcal numeric not null check (kcal >= 0),
  protein numeric not null default 0 check (protein >= 0),
  created_at timestamptz not null default now()
);

create index if not exists fitness_entries_user_date_idx
  on fitness_entries (user_id, date desc);
create index if not exists fitness_presets_user_sort_idx
  on fitness_presets (user_id, sort_order);

alter table fitness_presets enable row level security;
alter table fitness_days enable row level security;
alter table fitness_entries enable row level security;

drop policy if exists "own fitness_presets" on fitness_presets;
create policy "own fitness_presets" on fitness_presets
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own fitness_days" on fitness_days;
create policy "own fitness_days" on fitness_days
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own fitness_entries" on fitness_entries;
create policy "own fitness_entries" on fitness_entries
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
