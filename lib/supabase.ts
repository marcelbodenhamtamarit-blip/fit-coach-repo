import { createClient } from "@supabase/supabase-js"

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    "[supabase] NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY is missing. Set them in your environment (Vercel project settings).",
  )
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey)

// --- Row shapes as stored in Postgres (snake_case) ---

export type TransactionRow = {
  id: string
  date: string
  description: string
  category: string
  amount: number
  currency: string | null
  original_amount: number | null
  week_number: number | null
  created_at: string
}

export type UserPreferencesRow = {
  user_id: string
  home_currency: string
  language: string | null
  travel_mode: boolean | null
  travel_currency: string | null
  // 0=domingo...6=sábado (Date.getDay()). Ver lib/week.ts y Ajustes >
  // Preferencias > Inicio de semana.
  week_start_day: number | null
  // Ver Ajustes > Turnos y lib/shifts-store.tsx.
  shift_hourly_rate: number | null
  shift_tax_pct: number | null
  updated_at: string
}

export type ShiftRow = {
  id: string
  date: string
  start_time: string | null
  end_time: string | null
  hours: number
  shift_type: string
  status: string
  notes: string | null
  transaction_id: string | null
  created_at: string
}

export type RecurringTransactionRow = {
  id: string
  description: string
  category: string
  amount: number
  active: boolean
  frequency: string
  pay_day: number | null
  last_created_month: string | null
  created_at: string
}

export type ProfileRow = {
  id: number
  name: string
  calorie_goal: number
  protein_goal: number
  weight_goal: number
  updated_at: string
}

export type PantryItemRow = {
  id: string
  name: string
  quantity_grams: number
  calories_per_100g: number
  protein_per_100g: number
  carbs_per_100g: number
  fat_per_100g: number
  price_per_kg: number
  woolworths_url: string | null
  date_added: string
  created_at: string
}

export type BodyMetricRow = {
  id: string
  date: string
  weight: number
  body_fat: number | null
  waist: number | null
  created_at: string
}

export type MealRow = {
  id: string
  date: string
  total_calories: number
  total_protein: number
  total_carbs: number
  total_fat: number
  total_cost: number
  created_at: string
}

export type AutomationRow = {
  id: string
  name: string
  active: boolean
  trigger_type: string
  schedule_frequency: string | null
  schedule_time: string | null
  schedule_weekday: number | null
  condition_metric: string | null
  condition_operator: string | null
  condition_value: number | null
  condition_category: string | null
  condition_cooldown_hours: number
  action_type: string
  message_title: string
  message_body: string
  last_triggered_at: string | null
  created_at: string
}

export type AutomationEventRow = {
  id: string
  automation_id: string | null
  title: string
  body: string
  action_type: string
  push_sent: boolean
  popup_seen: boolean
  created_at: string
}

export type InvestmentRow = {
  id: string
  name: string
  type: string
  currency: string
  current_value: number
  // La tabla real (supabase-migrations/investments.sql) tiene una columna
  // genérica "updated_at" como el resto de tablas de la app, no
  // "current_value_updated_at" — este tipo tenía el nombre equivocado, lo
  // que hacía fallar contra Postgres cualquier insert/update que la
  // incluyera (columna inexistente).
  updated_at: string
  archived: boolean
  created_at: string
  symbol: string | null
  quantity: number | null
  price_unit: string | null
}

export type MarketPriceRow = {
  symbol: string
  price_date: string
  price: number
  fetched_at: string
}

export type InvestmentContributionRow = {
  id: string
  investment_id: string
  amount: number
  // La columna real en Supabase es "contributed_at" (no "date" — la
  // migración investments.sql dice "date", pero la tabla ya existía con
  // este nombre antes de ejecutarla, así que "create table if not exists"
  // no la tocó; confirmado con list_tables el 29 oct 2026, mismo tipo de
  // desajuste silencioso que current_value_updated_at/updated_at).
  contributed_at: string
  note: string | null
  created_at: string
}

export type PushSubscriptionRow = {
  id: string
  endpoint: string
  p256dh: string
  auth: string
  user_agent: string | null
  created_at: string
}

export type MealIngredientRow = {
  id: string
  meal_id: string
  name: string
  quantity_grams: number
  calories_per_100g: number
  protein_per_100g: number
  carbs_per_100g: number
  fat_per_100g: number
  price_per_kg: number
  woolworths_url: string | null
}

// Ver supabase-migrations/partner-savings.sql y
// lib/partner-savings-store.tsx. Una fila por usuario (el objetivo fijo de
// ahorro de la pareja).
export type SavingsGoalRow = {
  user_id: string
  target_amount: number
  frequency: string
  currency: string
  created_at: string
  updated_at: string
}

// Ver supabase-migrations/fitness.sql y lib/fitness.ts (MVP Fitness
// privado, gate por email en la UI + RLS por usuario).
export type FitnessPresetRow = {
  id: string
  user_id: string
  name: string
  kcal: number
  protein: number
  sort_order: number
  created_at: string
  updated_at: string
}

export type FitnessDayRow = {
  user_id: string
  date: string
  weight_kg: number | null
  steps: number | null
  sport: string | null
  burned_kcal: number | null
  note: string | null
  created_at: string
  updated_at: string
}

export type FitnessEntryRow = {
  id: string
  user_id: string
  date: string
  name: string
  kcal: number
  protein: number
  created_at: string
}

// Ver supabase-migrations/fitness-strava.sql y
// lib/fitness-strava.server.ts. Tokens OAuth de Strava: tabla solo
// accesible con service role desde servidor (RLS sin políticas), nunca
// desde el cliente. Este tipo es solo documentación del esquema.
export type FitnessStravaTokenRow = {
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

// Un check-in por periodo (semana o mes, según savings_goals.frequency).
export type SavingsCheckinRow = {
  id: string
  user_id: string
  period_key: string
  saved_amount: number
  met_goal: boolean
  reported: boolean
  reported_at: string | null
  created_at: string
}
