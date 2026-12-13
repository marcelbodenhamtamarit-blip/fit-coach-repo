import { NextRequest, NextResponse } from "next/server"
import {
  StravaSyncError,
  requireFitnessUser,
  stravaAuthorizeUrl,
} from "@/lib/fitness-strava.server"

// Inicia la conexión con Strava. Requiere sesión Supabase de la cuenta
// autorizada (Authorization: Bearer <token>, mismo patrón que
// /api/push/test) y devuelve la URL de autorización de Strava para que
// el cliente navegue a ella. El state va firmado y ata el callback a
// este usuario; ningún secreto sale del servidor.
export async function POST(req: NextRequest) {
  try {
    const user = await requireFitnessUser(req)
    return NextResponse.json({ ok: true, url: stravaAuthorizeUrl(req, user.id) })
  } catch (err) {
    const status = err instanceof StravaSyncError ? err.status : 500
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error conectando con Strava." },
      { status },
    )
  }
}
