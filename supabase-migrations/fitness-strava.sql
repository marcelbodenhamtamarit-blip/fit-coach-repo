-- MVP Fitness: conexión directa con Strava (sincronización de
-- actividades en fitness_days). Tokens OAuth de Strava por usuario.
--
-- Seguridad: RLS activado SIN políticas para anon/authenticated y
-- permisos revocados a esos roles. Solo la service role (rutas de
-- servidor app/api/fitness/strava/*) puede leer/escribir esta tabla,
-- así los tokens nunca son accesibles desde el navegador, ni siquiera
-- por el propio dueño con su sesión.
--
-- Seguro de ejecutar varias veces (if not exists / drop policy if
-- exists). Ejecutar una vez en el SQL editor de Supabase, después de
-- fitness.sql. Hasta entonces, conectar/sincronizar Strava devolverá
-- un error claro en la pestaña Fitness.

create table if not exists fitness_strava_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  athlete_id bigint,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  scope text,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table fitness_strava_tokens enable row level security;

-- Sin políticas a propósito: denegar todo a anon/authenticated.
drop policy if exists "own fitness_strava_tokens" on fitness_strava_tokens;

revoke all on table fitness_strava_tokens from anon;
revoke all on table fitness_strava_tokens from authenticated;
