import { NextRequest, NextResponse } from "next/server"
import {
  StravaSyncError,
  createFitnessAdminClient,
  requireFitnessUser,
  stravaStatus,
} from "@/lib/fitness-strava.server"

// Estado de la conexión Strava para la UI. Requiere sesión de la cuenta
// autorizada. Nunca devuelve tokens, solo si está configurado/conectado
// y la última sincronización.
export async function GET(req: NextRequest) {
  try {
    const user = await requireFitnessUser(req)
    const admin = createFitnessAdminClient()
    return NextResponse.json({ ok: true, ...(await stravaStatus(admin, user.id)) })
  } catch (err) {
    const status = err instanceof StravaSyncError ? err.status : 500
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error leyendo el estado de Strava." },
      { status },
    )
  }
}
