// MVP Fitness (privado): plan semanal, objetivos y comidas habituales
// estimadas. Sin pesar comida: cada botón es una porción típica con
// kcal/proteína aproximadas, editable por el usuario (fitness_presets).
//
// Gate: la pestaña Fitness solo se muestra a los correos de
// NEXT_PUBLIC_FITNESS_EMAILS (lista separada por comas) o, si esa variable
// no está puesta, a la misma cuenta beta del rediseño
// (lib/redesign-beta.ts). En servidor, el endpoint de recordatorio usa
// FITNESS_EMAILS / NEXT_PUBLIC_FITNESS_EMAILS / NEXT_PUBLIC_OWNER_EMAIL.
// Además, todas las tablas fitness_* llevan RLS por auth.uid(), así que
// aunque alguien forzara la UI solo vería sus propios datos.

import { REDESIGN_BETA_EMAILS } from "./redesign-beta"

function parseEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export const FITNESS_EMAILS: string[] = (() => {
  const fromEnv = parseEmails(process.env.NEXT_PUBLIC_FITNESS_EMAILS)
  return fromEnv.length > 0 ? fromEnv : REDESIGN_BETA_EMAILS.map((e) => e.toLowerCase())
})()

export function isFitnessUser(email: string | null | undefined): boolean {
  const e = (email ?? "").trim().toLowerCase()
  if (!e) return false
  return FITNESS_EMAILS.includes(e)
}

// Objetivos iniciales (media 2.650 kcal/día, proteína 155 g). El objetivo
// del día se ajusta por tipo de entreno; si hay kcal quemadas registradas
// (manual o Intervals.icu/Garmin vía Intervals), se suma solo una parte
// para no borrar el déficit.
export const FITNESS_GOALS = {
  protein: 155,
  restKcal: 2550,
  easyKcal: 2650,
  hardKcal: 2750,
} as const

export type WorkoutKind = "rest" | "easy" | "hard" | "strength"

export type PlannedWorkout = {
  title: string
  detail: string
  kind: WorkoutKind
  targetKcal: number
}

// Plan semanal inicial (0 = domingo ... 6 = sábado, Date.getDay()).
export const WEEKLY_PLAN: Record<number, PlannedWorkout> = {
  0: {
    title: "Descanso",
    detail: "Descanso o caminata tranquila. Sin prisa.",
    kind: "rest",
    targetKcal: FITNESS_GOALS.restKcal,
  },
  1: {
    title: "Suave 5 km + progresivos + tronco",
    detail: "5 km suaves (6:50-7:10/km, FC ≤140), 4 progresivos de 20 s y 12 min de tronco en casa.",
    kind: "easy",
    targetKcal: FITNESS_GOALS.easyKcal,
  },
  2: {
    title: "Descanso",
    detail: "Descanso o caminata suave de 30 min.",
    kind: "rest",
    targetKcal: FITNESS_GOALS.restKcal,
  },
  3: {
    title: "Series 6×3 min",
    detail: "15 min suave + 6×3 min a ~5:50/km con 2 min de trote entre series + 10 min suave.",
    kind: "hard",
    targetKcal: FITNESS_GOALS.hardKcal,
  },
  4: {
    title: "Tronco + core",
    detail: "15-20 min: flexiones, remo con mochila, fondos en silla, dead bug, bird dog y planchas.",
    kind: "strength",
    targetKcal: FITNESS_GOALS.easyKcal,
  },
  5: {
    title: "Suave opcional 5 km",
    detail: "5 km muy suaves o descanso si hay pádel o piernas cargadas.",
    kind: "easy",
    targetKcal: FITNESS_GOALS.easyKcal,
  },
  6: {
    title: "Tirada larga 13 km suave",
    detail: "13 km suaves (6:50-7:10/km), sin final rápido. Agua y electrolitos.",
    kind: "hard",
    targetKcal: FITNESS_GOALS.hardKcal,
  },
}

export function workoutForDate(dateISO: string): PlannedWorkout {
  const day = new Date(dateISO + "T00:00:00").getDay()
  return WEEKLY_PLAN[day] ?? WEEKLY_PLAN[0]
}

// Objetivo del día: base por entreno + 25% de las kcal quemadas por encima
// de 400 (solo la parte "extra" de un día muy activo), con techo +250.
// Así un día duro no se convierte en barra libre.
export function targetKcalForDay(dateISO: string, burnedKcal: number | null | undefined): number {
  const base = workoutForDate(dateISO).targetKcal
  if (!burnedKcal || burnedKcal <= 400) return base
  const extra = Math.min(250, Math.round((burnedKcal - 400) * 0.25))
  return base + extra
}

export type FitnessPreset = {
  id: string
  name: string
  kcal: number
  protein: number
  sortOrder: number
}

// Porciones típicas estimadas (editables en la UI). No son valores de
// báscula: sirven para llevar la cuenta a ojo y corregir con el peso
// medio semanal.
export const DEFAULT_PRESETS: Omit<FitnessPreset, "id">[] = [
  { name: "Desayuno granola", kcal: 450, protein: 18, sortOrder: 1 },
  { name: "Comida trabajo", kcal: 750, protein: 45, sortOrder: 2 },
  { name: "Batido proteína", kcal: 180, protein: 30, sortOrder: 3 },
  { name: "Merienda", kcal: 350, protein: 20, sortOrder: 4 },
  { name: "Cena pollo y arroz", kcal: 700, protein: 55, sortOrder: 5 },
  { name: "Galletas", kcal: 300, protein: 4, sortOrder: 6 },
]

export type FitnessEntry = {
  id: string
  date: string
  name: string
  kcal: number
  protein: number
  createdAt: string
}

export type FitnessDay = {
  date: string
  weightKg: number | null
  steps: number | null
  sport: string | null
  burnedKcal: number | null
  note: string | null
}
