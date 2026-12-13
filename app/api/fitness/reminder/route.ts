import { NextRequest, NextResponse } from "next/server"
import { createServiceRoleClient, sendPushToUser } from "@/lib/send-push.server"
import { FITNESS_GOALS, workoutForDate } from "@/lib/fitness"
import { REDESIGN_BETA_EMAILS } from "@/lib/redesign-beta"

// Recordatorio push del entreno del día (MVP Fitness privado).
//
// Protección: mismo patrón que /api/automations/evaluate —
// Authorization: Bearer <CRON_SECRET> (lo que manda Vercel Cron) o
// ?secret=<CRON_SECRET> para un cron externo (cron-job.org, etc.).
// No se añade a vercel.json en el MVP para no cambiar el comportamiento
// de despliegue actual: apuntar un cron diario (p. ej. 06:30 Europe/Madrid)
// a /api/fitness/reminder cuando se quiera activar.
//
// Destinatarios: FITNESS_EMAILS (servidor) o NEXT_PUBLIC_FITNESS_EMAILS,
// separados por comas; si no están, NEXT_PUBLIC_OWNER_EMAIL; si tampoco,
// la cuenta beta de lib/redesign-beta.ts. Solo se envía a usuarios que ya
// tengan suscripción push guardada (Ajustes > Recordatorios / PWA).

const TZ = process.env.FITNESS_TZ || process.env.AUTOMATIONS_TZ || "Europe/Madrid"

function todayISO(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date())
}

function recipientEmails(): string[] {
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

async function handle(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const secret = new URL(req.url).searchParams.get("secret")
  const authHeader = req.headers.get("authorization") || ""
  const authorized = !!cronSecret && (authHeader === `Bearer ${cronSecret}` || secret === cronSecret)
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const admin = createServiceRoleClient()
  const emails = recipientEmails()
  const today = todayISO()
  const workout = workoutForDate(today)

  const { data: usersData, error: usersError } = await admin.auth.admin.listUsers()
  if (usersError) return NextResponse.json({ error: usersError.message }, { status: 500 })

  const recipients = (usersData.users ?? []).filter((u) => emails.includes((u.email ?? "").toLowerCase()))

  let sent = 0
  const errors: string[] = []
  for (const user of recipients) {
    try {
      const result = await sendPushToUser(admin, user.id, {
        title: `Hoy toca: ${workout.title}`,
        body: `${workout.detail} Objetivo: ${workout.targetKcal.toLocaleString("es-ES")} kcal · ${FITNESS_GOALS.protein} g de proteína.`,
        url: "/",
        tag: `fitness-${today}`,
      })
      sent += result.sent
      errors.push(...result.errors)
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err))
    }
  }

  return NextResponse.json({ ok: true, date: today, workout: workout.title, recipients: recipients.length, sent, errors })
}

export async function GET(req: NextRequest) {
  return handle(req)
}

export async function POST(req: NextRequest) {
  return handle(req)
}
