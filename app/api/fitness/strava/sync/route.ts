import { NextRequest, NextResponse } from "next/server"
import {
  StravaSyncError,
  createFitnessAdminClient,
  isCronAuthorized,
  requireFitnessUser,
  syncStravaForAllAuthorized,
  syncStravaForUser,
} from "@/lib/fitness-strava.server"

// Sincroniza actividades recientes de Strava (últimos 14 días) en
// fitness_days: sport, kcal quemadas y nota. Idempotente; no pisa peso,
// pasos ni comidas. Los pasos no vienen de Strava: quedan manuales.
//
// Dos modos de autorización:
// - Sesión Supabase de la cuenta autorizada (botón "Sincronizar Strava"
//   y auto-sync al abrir la pestaña Fitness).
// - CRON_SECRET (Authorization: Bearer <CRON_SECRET> o ?secret=...),
//   mismo patrón que /api/fitness/reminder, para un cron diario que
//   sincronice sin abrir la app. No se añade a vercel.json en el MVP:
//   apuntar Vercel Cron o un pinger externo a /api/fitness/strava/sync
//   (p. ej. cada mañana y cada noche, Europe/Madrid vía FITNESS_TZ).
async function handle(req: NextRequest) {
  try {
    const admin = createFitnessAdminClient()

    if (isCronAuthorized(req)) {
      const result = await syncStravaForAllAuthorized(admin)
      return NextResponse.json({ ok: true, mode: "cron", ...result })
    }

    const user = await requireFitnessUser(req)
    const result = await syncStravaForUser(admin, user.id)
    return NextResponse.json({ ok: true, mode: "manual", ...result })
  } catch (err) {
    const status = err instanceof StravaSyncError ? err.status : 500
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error sincronizando con Strava." },
      { status },
    )
  }
}

export async function GET(req: NextRequest) {
  return handle(req)
}

export async function POST(req: NextRequest) {
  return handle(req)
}
