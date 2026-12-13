// Sincronización directa con Strava para el MVP Fitness (privado).
//
// Solo servidor: nunca importar desde componentes cliente. Los tokens de
// Strava viven en la tabla fitness_strava_tokens, que tiene RLS activado
// SIN políticas para anon/authenticated: solo la service role (este
// código) puede leerlos/escribirlos, así que nunca llegan al navegador.
// Ver supabase-migrations/fitness-strava.sql.
//
// Camino principal de actividades = Strava directo (Intervals.icu queda
// como botón opcional heredado en la UI, sin uso por defecto).
//
// Variables de entorno (servidor, Vercel):
// - STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET: de la app API de Strava
//   (strava.com > Settings > My API Application).
// - STRAVA_REDIRECT_URI (opcional): por defecto
//   <origin>/api/fitness/strava/callback. Debe coincidir con el dominio
//   de autorización configurado en la app de Strava.
// - FITNESS_TZ (opcional, defecto Europe/Madrid): zona para agrupar
//   actividades por día.
// - SUPABASE_SERVICE_ROLE_KEY: ya usada por push/automatizaciones.

import { createHmac, randomBytes, timingSafeEqual } from "crypto"
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js"
import { REDESIGN_BETA_EMAILS } from "./redesign-beta"

const TZ = process.env.FITNESS_TZ || process.env.AUTOMATIONS_TZ || "Europe/Madrid"
const SYNC_DAYS = 14

export type StravaTokenRow = {
  user_id: string
  athlete_id: number | null
  access_token: string
  refresh_token: string
  expires_at: string
  scope: string | null
  last_sync_at: string | null
  created_at: string
  updated_at: string
}

type StravaActivity = {
  id: number
  name?: string
  type?: string
  sport_type?: string
  distance?: number
  moving_time?: number
  elapsed_time?: number
  start_date?: string
  start_date_local?: string
  average_speed?: number
  average_heartrate?: number
  calories?: number
  kilojoules?: number
}

export function fitnessServerEmails(): string[] {
  const raw =
    process.env.FITNESS_EMAILS ||
    process.env.NEXT_PUBLIC_FITNESS_EMAILS ||
    process.env.NEXT_PUBLIC_OWNER_EMAIL ||
    REDESIGN_BETA_EMAILS.join(",")
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export function isFitnessServerUser(email: string | null | undefined): boolean {
  const e = (email ?? "").trim().toLowerCase()
  return !!e && fitnessServerEmails().includes(e)
}

export function stravaConfigured(): boolean {
  return !!process.env.STRAVA_CLIENT_ID && !!process.env.STRAVA_CLIENT_SECRET
}

function requireStravaConfig(): { clientId: string; clientSecret: string } {
  const clientId = process.env.STRAVA_CLIENT_ID
  const clientSecret = process.env.STRAVA_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new StravaSyncError(
      "Strava no está configurado: faltan STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET en Vercel.",
      503,
    )
  }
  return { clientId, clientSecret }
}

export class StravaSyncError extends Error {
  status: number
  constructor(message: string, status = 500) {
    super(message)
    this.status = status
  }
}

export function createFitnessAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    throw new StravaSyncError("Falta SUPABASE_SERVICE_ROLE_KEY en el servidor.", 503)
  }
  return createClient(url, serviceKey, { auth: { persistSession: false } })
}

// Verifica la sesión Supabase del cliente (Authorization: Bearer <token>)
// y el gate por email. Devuelve el usuario o lanza StravaSyncError.
export async function requireFitnessUser(req: Request): Promise<User> {
  const authHeader = req.headers.get("authorization") || ""
  const token = authHeader.replace(/^Bearer\s+/i, "").trim()
  if (!token) throw new StravaSyncError("Falta la sesión.", 401)

  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } },
  )
  const { data, error } = await anon.auth.getUser(token)
  if (error || !data.user) throw new StravaSyncError("Sesión no válida.", 401)
  if (!isFitnessServerUser(data.user.email)) {
    throw new StravaSyncError("Esta cuenta no tiene acceso a Fitness.", 403)
  }
  return data.user
}

export function isCronAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  const secret = new URL(req.url).searchParams.get("secret")
  const authHeader = req.headers.get("authorization") || ""
  return authHeader === `Bearer ${cronSecret}` || secret === cronSecret
}

// --- OAuth ---------------------------------------------------------------

function redirectUri(req: Request): string {
  if (process.env.STRAVA_REDIRECT_URI) return process.env.STRAVA_REDIRECT_URI
  return new URL("/api/fitness/strava/callback", new URL(req.url).origin).toString()
}

// state firmado (HMAC con el client secret) que ata el callback al
// usuario Supabase que inició la conexión, sin guardar nada en cliente.
function signState(userId: string): string {
  const { clientSecret } = requireStravaConfig()
  const payload = Buffer.from(
    JSON.stringify({ userId, exp: Date.now() + 10 * 60 * 1000, nonce: randomBytes(8).toString("hex") }),
  ).toString("base64url")
  const sig = createHmac("sha256", clientSecret).update(payload).digest("base64url")
  return `${payload}.${sig}`
}

export function verifyState(state: string | null): string | null {
  if (!state) return null
  const { clientSecret } = requireStravaConfig()
  const [payload, sig] = state.split(".")
  if (!payload || !sig) return null
  const expected = createHmac("sha256", clientSecret).update(payload).digest("base64url")
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      userId?: string
      exp?: number
    }
    if (!parsed.userId || !parsed.exp || parsed.exp < Date.now()) return null
    return parsed.userId
  } catch {
    return null
  }
}

export function stravaAuthorizeUrl(req: Request, userId: string): string {
  const { clientId } = requireStravaConfig()
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(req),
    response_type: "code",
    approval_prompt: "auto",
    scope: "read,activity:read_all",
    state: signState(userId),
  })
  return `https://www.strava.com/oauth/authorize?${params.toString()}`
}

type StravaTokenResponse = {
  access_token: string
  refresh_token: string
  expires_at: number
  scope?: string
  athlete?: { id: number }
}

async function stravaTokenRequest(body: Record<string, string>): Promise<StravaTokenResponse> {
  const { clientId, clientSecret } = requireStravaConfig()
  const res = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, ...body }),
  })
  if (!res.ok) {
    throw new StravaSyncError(
      res.status === 401 || res.status === 400
        ? "Strava rechazó la autorización. Vuelve a conectar la cuenta."
        : `Strava devolvió un error (${res.status}) al pedir el token.`,
      502,
    )
  }
  return (await res.json()) as StravaTokenResponse
}

async function saveTokens(
  admin: SupabaseClient,
  userId: string,
  tokens: StravaTokenResponse,
  previous?: StravaTokenRow | null,
): Promise<void> {
  const { error } = await admin.from("fitness_strava_tokens").upsert(
    {
      user_id: userId,
      athlete_id: tokens.athlete?.id ?? previous?.athlete_id ?? null,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: new Date(tokens.expires_at * 1000).toISOString(),
      scope: tokens.scope ?? previous?.scope ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  )
  if (error) {
    throw new StravaSyncError(
      "No se pudieron guardar los tokens de Strava. ¿Está aplicada la migración fitness-strava.sql?",
      500,
    )
  }
}

export async function exchangeStravaCode(
  admin: SupabaseClient,
  userId: string,
  code: string,
): Promise<void> {
  // El gate se vuelve a comprobar en el callback: el state ata el flujo a
  // este usuario, pero confirmamos que sigue siendo la cuenta autorizada.
  const { data, error } = await admin.auth.admin.getUserById(userId)
  if (error || !data.user || !isFitnessServerUser(data.user.email)) {
    throw new StravaSyncError("Esta cuenta no tiene acceso a Fitness.", 403)
  }
  const tokens = await stravaTokenRequest({ code, grant_type: "authorization_code" })
  await saveTokens(admin, userId, tokens)
}

async function getTokenRow(admin: SupabaseClient, userId: string): Promise<StravaTokenRow | null> {
  const { data, error } = await admin
    .from("fitness_strava_tokens")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle()
  if (error) {
    throw new StravaSyncError(
      "No se pudo leer la conexión de Strava. ¿Está aplicada la migración fitness-strava.sql?",
      500,
    )
  }
  return (data as StravaTokenRow | null) ?? null
}

export async function stravaStatus(
  admin: SupabaseClient,
  userId: string,
): Promise<{
  configured: boolean
  connected: boolean
  athleteId: number | null
  lastSyncAt: string | null
  error: string | null
}> {
  if (!stravaConfigured()) {
    return { configured: false, connected: false, athleteId: null, lastSyncAt: null, error: null }
  }
  try {
    const row = await getTokenRow(admin, userId)
    return {
      configured: true,
      connected: !!row,
      athleteId: row?.athlete_id ?? null,
      lastSyncAt: row?.last_sync_at ?? null,
      error: null,
    }
  } catch (err) {
    return {
      configured: true,
      connected: false,
      athleteId: null,
      lastSyncAt: null,
      error: err instanceof Error ? err.message : "Error leyendo la conexión de Strava.",
    }
  }
}

async function freshAccessToken(admin: SupabaseClient, row: StravaTokenRow): Promise<string> {
  if (new Date(row.expires_at).getTime() > Date.now() + 60_000) return row.access_token
  const tokens = await stravaTokenRequest({
    grant_type: "refresh_token",
    refresh_token: row.refresh_token,
  })
  await saveTokens(admin, row.user_id, tokens, row)
  return tokens.access_token
}

// --- Sync ----------------------------------------------------------------

const SPORT_LABELS: Record<string, string> = {
  Run: "Carrera",
  TrailRun: "Carrera de montaña",
  VirtualRun: "Carrera virtual",
  Walk: "Caminata",
  Hike: "Senderismo",
  Ride: "Ciclismo",
  VirtualRide: "Ciclismo virtual",
  MountainBikeRide: "BTT",
  GravelRide: "Gravel",
  Swim: "Natación",
  Workout: "Entreno",
  WeightTraining: "Fuerza",
  Crossfit: "CrossFit",
  Yoga: "Yoga",
  Padel: "Pádel",
  Tennis: "Tenis",
  Soccer: "Fútbol",
}

function fmtNum(n: number, decimals = 1): string {
  return n.toFixed(decimals).replace(".", ",")
}

function activityLabel(a: StravaActivity): string {
  const type = a.sport_type || a.type || "Workout"
  const parts = [SPORT_LABELS[type] ?? type]
  const distanceKm = (a.distance ?? 0) / 1000
  if (distanceKm >= 0.1) parts.push(`${fmtNum(distanceKm)} km`)
  const moving = a.moving_time ?? a.elapsed_time ?? 0
  if (distanceKm >= 0.5 && moving > 0 && /Run|Walk|Hike/.test(type)) {
    const paceSec = moving / distanceKm
    const min = Math.floor(paceSec / 60)
    const sec = Math.round(paceSec % 60)
    parts.push(`${min}:${String(sec).padStart(2, "0")}/km`)
  } else if (distanceKm >= 0.5 && moving > 0 && /Ride/.test(type)) {
    parts.push(`${fmtNum(distanceKm / (moving / 3600))} km/h`)
  }
  if (a.average_heartrate) parts.push(`FC ${Math.round(a.average_heartrate)}`)
  return parts.join(" · ")
}

// Kcal quemadas: Strava no siempre da `calories` en el listado de
// actividades. Si falta, se estima de forma transparente (se marca en la
// nota del día) con el peso registrado más reciente o 86 kg por defecto.
function activityKcal(a: StravaActivity, weightKg: number): { kcal: number; estimated: boolean } {
  if (a.calories && a.calories > 0) return { kcal: Math.round(a.calories), estimated: false }
  if (a.kilojoules && a.kilojoules > 0) {
    // kJ mecánicos ≈ kcal metabólicas en ciclismo (eficiencia ~24%).
    return { kcal: Math.round(a.kilojoules), estimated: true }
  }
  const type = a.sport_type || a.type || ""
  const distanceKm = (a.distance ?? 0) / 1000
  const hours = (a.moving_time ?? a.elapsed_time ?? 0) / 3600
  if (/Run/.test(type) && distanceKm > 0) return { kcal: Math.round(distanceKm * weightKg), estimated: true }
  if (/Walk|Hike/.test(type) && distanceKm > 0) {
    return { kcal: Math.round(distanceKm * weightKg * 0.55), estimated: true }
  }
  const met = /Ride/.test(type) ? 7 : /Swim/.test(type) ? 8 : /Padel|Tennis|Soccer/.test(type) ? 7 : 5
  return { kcal: Math.round(hours * weightKg * met), estimated: true }
}

function activityDateISO(a: StravaActivity): string | null {
  if (a.start_date) {
    const d = new Date(a.start_date)
    if (!Number.isNaN(d.getTime())) {
      return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d)
    }
  }
  return a.start_date_local ? a.start_date_local.slice(0, 10) : null
}

export type StravaSyncResult = {
  activities: number
  daysUpdated: number
  days: { date: string; sport: string; burnedKcal: number }[]
}

export async function syncStravaForUser(
  admin: SupabaseClient,
  userId: string,
): Promise<StravaSyncResult> {
  requireStravaConfig()
  const row = await getTokenRow(admin, userId)
  if (!row) throw new StravaSyncError("Strava no está conectado todavía.", 409)

  const accessToken = await freshAccessToken(admin, row)
  const after = Math.floor(Date.now() / 1000) - SYNC_DAYS * 24 * 3600
  const res = await fetch(
    `https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=100&page=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )
  if (!res.ok) {
    throw new StravaSyncError(
      res.status === 401
        ? "Strava rechazó el acceso. Vuelve a conectar la cuenta."
        : `Strava devolvió un error (${res.status}) al leer actividades.`,
      502,
    )
  }
  const activities = (await res.json()) as StravaActivity[]

  // Peso más reciente registrado para estimar kcal cuando Strava no las da.
  const { data: weightRows } = await admin
    .from("fitness_days")
    .select("weight_kg")
    .eq("user_id", userId)
    .not("weight_kg", "is", null)
    .order("date", { ascending: false })
    .limit(1)
  const weightKg = weightRows?.[0]?.weight_kg ? Number(weightRows[0].weight_kg) : 86

  const byDate = new Map<string, { labels: string[]; kcal: number; estimated: boolean }>()
  for (const activity of activities) {
    const date = activityDateISO(activity)
    if (!date) continue
    const { kcal, estimated } = activityKcal(activity, weightKg)
    const entry = byDate.get(date) ?? { labels: [], kcal: 0, estimated: false }
    entry.labels.push(activityLabel(activity))
    entry.kcal += kcal
    entry.estimated = entry.estimated || estimated
    byDate.set(date, entry)
  }

  const days: StravaSyncResult["days"] = []
  for (const [date, entry] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const { data: existing } = await admin
      .from("fitness_days")
      .select("*")
      .eq("user_id", userId)
      .eq("date", date)
      .maybeSingle()

    const sport = entry.labels.join(" + ")
    const stravaNote = entry.estimated
      ? "Strava: kcal quemadas estimadas (Strava no las dio)."
      : "Strava: sincronizado."
    const manualNote = (existing?.note ?? "")
      .split("\n")
      .filter((line: string) => !line.startsWith("Strava:"))
      .join("\n")
      .trim()
    const note = manualNote ? `${manualNote}\n${stravaNote}` : stravaNote

    // Upsert idempotente: solo se pisan sport/burned/note de Strava; el
    // peso, los pasos y las comidas (otra tabla) quedan intactos.
    const { error } = await admin.from("fitness_days").upsert(
      {
        user_id: userId,
        date,
        weight_kg: existing?.weight_kg ?? null,
        steps: existing?.steps ?? null,
        sport,
        burned_kcal: entry.kcal,
        note,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,date" },
    )
    if (error) throw new StravaSyncError("No se pudo guardar el día sincronizado en Supabase.", 500)
    days.push({ date, sport, burnedKcal: entry.kcal })
  }

  await admin
    .from("fitness_strava_tokens")
    .update({ last_sync_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("user_id", userId)

  return { activities: activities.length, daysUpdated: days.length, days }
}

// Sync de cron: todas las cuentas conectadas que pasen el gate por email.
export async function syncStravaForAllAuthorized(
  admin: SupabaseClient,
): Promise<{ users: number; results: StravaSyncResult[]; errors: string[] }> {
  requireStravaConfig()
  const { data: rows, error } = await admin.from("fitness_strava_tokens").select("user_id")
  if (error) {
    throw new StravaSyncError(
      "No se pudo leer la conexión de Strava. ¿Está aplicada la migración fitness-strava.sql?",
      500,
    )
  }
  const results: StravaSyncResult[] = []
  const errors: string[] = []
  let users = 0
  for (const row of rows ?? []) {
    const { data } = await admin.auth.admin.getUserById(row.user_id)
    if (!data.user || !isFitnessServerUser(data.user.email)) continue
    users += 1
    try {
      results.push(await syncStravaForUser(admin, row.user_id))
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err))
    }
  }
  return { users, results, errors }
}
