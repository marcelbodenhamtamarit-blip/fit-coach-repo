import { NextRequest, NextResponse } from "next/server"
import {
  createFitnessAdminClient,
  exchangeStravaCode,
  verifyState,
} from "@/lib/fitness-strava.server"

// Callback OAuth de Strava. El state firmado identifica al usuario
// Supabase que inició la conexión (aquí no hay sesión del navegador).
// Intercambia el code por tokens y los guarda solo en servidor
// (fitness_strava_tokens, sin acceso desde cliente). Redirige a la app
// con ?strava=connected|error, sin detalles sensibles en la URL.
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const home = new URL("/", url.origin)
  const code = url.searchParams.get("code")

  try {
    const userId = verifyState(url.searchParams.get("state"))
    if (!code || !userId) {
      home.searchParams.set("strava", "error")
      return NextResponse.redirect(home)
    }
    const admin = createFitnessAdminClient()
    await exchangeStravaCode(admin, userId, code)
    home.searchParams.set("strava", "connected")
  } catch {
    home.searchParams.set("strava", "error")
  }
  return NextResponse.redirect(home)
}
