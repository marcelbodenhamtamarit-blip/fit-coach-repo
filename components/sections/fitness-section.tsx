"use client"

// MVP Fitness (privado, ver lib/fitness.ts): tabla del día sin pesar
// comida. Botones de porciones típicas estimadas + comida manual, peso /
// pasos / deporte del día y vista semanal simple.
//
// Persistencia: Supabase (fitness_presets / fitness_days / fitness_entries,
// RLS por usuario, ver supabase-migrations/fitness.sql). Si las tablas aún
// no existen (migración sin aplicar) degrada a localStorage y lo avisa,
// para poder probar la UI antes de tocar Supabase.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Activity, Flame, Footprints, Pencil, Plus, Scale, Trash2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { supabase, type FitnessDayRow, type FitnessEntryRow, type FitnessPresetRow } from "@/lib/supabase"
import { todayISO } from "@/lib/types"
import {
  DEFAULT_PRESETS,
  FITNESS_GOALS,
  targetKcalForDay,
  workoutForDate,
  type FitnessDay,
  type FitnessEntry,
  type FitnessPreset,
} from "@/lib/fitness"

const LOCAL_KEY = "zentos:fitness-mvp:v1"

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function parseNum(raw: string): number | null {
  const n = Number(raw.replace(",", "."))
  return Number.isFinite(n) && raw.trim() !== "" ? n : null
}

function addDays(dateISO: string, days: number): string {
  const d = new Date(dateISO + "T00:00:00")
  d.setDate(d.getDate() + days)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${dd}`
}

function dayLabel(dateISO: string): string {
  return new Date(dateISO + "T00:00:00").toLocaleDateString("es-ES", {
    weekday: "short",
    day: "numeric",
    month: "short",
  })
}

type LocalData = { presets: FitnessPreset[]; entries: FitnessEntry[]; days: FitnessDay[] }

function loadLocal(): LocalData {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (raw) return JSON.parse(raw) as LocalData
  } catch {
    // localStorage corrupto/no disponible: se empieza de cero.
  }
  return {
    presets: DEFAULT_PRESETS.map((p) => ({ ...p, id: uid() })),
    entries: [],
    days: [],
  }
}

export function FitnessSection({ userId }: { userId: string }) {
  const [date, setDate] = useState(todayISO())
  const [presets, setPresets] = useState<FitnessPreset[]>([])
  const [entries, setEntries] = useState<FitnessEntry[]>([])
  const [days, setDays] = useState<FitnessDay[]>([])
  const [localMode, setLocalMode] = useState(false)
  const [ready, setReady] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  // Conexión Strava (camino principal de actividades; Intervals queda
  // como botón opcional). Los tokens viven solo en servidor.
  const [strava, setStrava] = useState<{
    configured: boolean
    connected: boolean
    lastSyncAt: string | null
    error?: string | null
  } | null>(null)
  const [stravaBusy, setStravaBusy] = useState(false)
  const stravaAutoSynced = useRef(false)

  // Formulario de comida manual / edición de preset
  const [foodName, setFoodName] = useState("")
  const [foodKcal, setFoodKcal] = useState("")
  const [foodProtein, setFoodProtein] = useState("")
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null)

  // Formulario del día
  const [weight, setWeight] = useState("")
  const [steps, setSteps] = useState("")
  const [sport, setSport] = useState("")
  const [burned, setBurned] = useState("")

  const load = useCallback(async () => {
    const since = addDays(todayISO(), -21)
    const [presetsRes, entriesRes, daysRes] = await Promise.all([
      supabase.from("fitness_presets").select("*").order("sort_order", { ascending: true }),
      supabase.from("fitness_entries").select("*").gte("date", since).order("created_at", { ascending: true }),
      supabase.from("fitness_days").select("*").gte("date", since).order("date", { ascending: true }),
    ])

    if (presetsRes.error || entriesRes.error || daysRes.error) {
      const local = loadLocal()
      setPresets(local.presets)
      setEntries(local.entries)
      setDays(local.days)
      setLocalMode(true)
      setNotice(
        "Modo local: aún no está aplicada la migración de Supabase (supabase-migrations/fitness.sql). Los datos se guardan solo en este dispositivo.",
      )
      setReady(true)
      return
    }

    let loadedPresets = ((presetsRes.data ?? []) as FitnessPresetRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      kcal: Number(r.kcal),
      protein: Number(r.protein),
      sortOrder: r.sort_order,
    }))

    // Primera vez: sembrar los botones habituales por defecto.
    if (loadedPresets.length === 0) {
      const { data } = await supabase
        .from("fitness_presets")
        .insert(DEFAULT_PRESETS.map((p) => ({ user_id: userId, name: p.name, kcal: p.kcal, protein: p.protein, sort_order: p.sortOrder })))
        .select("*")
      if (data) {
        loadedPresets = (data as FitnessPresetRow[]).map((r) => ({
          id: r.id,
          name: r.name,
          kcal: Number(r.kcal),
          protein: Number(r.protein),
          sortOrder: r.sort_order,
        }))
      }
    }

    setPresets(loadedPresets)
    setEntries(
      ((entriesRes.data ?? []) as FitnessEntryRow[]).map((r) => ({
        id: r.id,
        date: r.date,
        name: r.name,
        kcal: Number(r.kcal),
        protein: Number(r.protein),
        createdAt: r.created_at,
      })),
    )
    setDays(
      ((daysRes.data ?? []) as FitnessDayRow[]).map((r) => ({
        date: r.date,
        weightKg: r.weight_kg != null ? Number(r.weight_kg) : null,
        steps: r.steps,
        sport: r.sport,
        burnedKcal: r.burned_kcal != null ? Number(r.burned_kcal) : null,
        note: r.note,
      })),
    )
    setReady(true)
  }, [userId])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!ready || !localMode) return
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ presets, entries, days } satisfies LocalData))
    } catch {
      // Sin espacio/permiso: la sesión sigue funcionando en memoria.
    }
  }, [ready, localMode, presets, entries, days])

  const day = days.find((d) => d.date === date) ?? null

  useEffect(() => {
    setWeight(day?.weightKg != null ? String(day.weightKg) : "")
    setSteps(day?.steps != null ? String(day.steps) : "")
    setSport(day?.sport ?? "")
    setBurned(day?.burnedKcal != null ? String(day.burnedKcal) : "")
    // Solo al cambiar de día (o al cargar): no pisar lo que se está escribiendo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, ready])

  const workout = workoutForDate(date)
  const targetKcal = targetKcalForDay(date, day?.burnedKcal)
  const todayEntries = entries.filter((e) => e.date === date)
  const consumedKcal = todayEntries.reduce((s, e) => s + e.kcal, 0)
  const consumedProtein = todayEntries.reduce((s, e) => s + e.protein, 0)
  const remainingKcal = targetKcal - consumedKcal

  const week = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(date, i - 6)
      const dayEntries = entries.filter((e) => e.date === d)
      const dayRow = days.find((x) => x.date === d) ?? null
      return {
        date: d,
        kcal: dayEntries.reduce((s, e) => s + e.kcal, 0),
        protein: dayEntries.reduce((s, e) => s + e.protein, 0),
        hasEntries: dayEntries.length > 0,
        weightKg: dayRow?.weightKg ?? null,
        steps: dayRow?.steps ?? null,
        sport: dayRow?.sport ?? null,
      }
    })
  }, [date, entries, days])

  const weekWeights = week.filter((d) => d.weightKg != null).map((d) => d.weightKg as number)
  const weekKcalDays = week.filter((d) => d.hasEntries)
  const avgWeight = weekWeights.length ? weekWeights.reduce((a, b) => a + b, 0) / weekWeights.length : null
  const avgKcal = weekKcalDays.length ? weekKcalDays.reduce((s, d) => s + d.kcal, 0) / weekKcalDays.length : null

  async function addEntry(name: string, kcal: number, protein: number) {
    if (localMode) {
      setEntries((list) => [...list, { id: uid(), date, name, kcal, protein, createdAt: new Date().toISOString() }])
      return
    }
    const { data, error } = await supabase
      .from("fitness_entries")
      .insert({ user_id: userId, date, name, kcal, protein })
      .select("*")
      .single()
    if (error || !data) {
      setNotice("No se pudo guardar la comida. Revisa la conexión e inténtalo otra vez.")
      return
    }
    const r = data as FitnessEntryRow
    setEntries((list) => [
      ...list,
      { id: r.id, date: r.date, name: r.name, kcal: Number(r.kcal), protein: Number(r.protein), createdAt: r.created_at },
    ])
  }

  async function deleteEntry(id: string) {
    setEntries((list) => list.filter((e) => e.id !== id))
    if (!localMode) await supabase.from("fitness_entries").delete().eq("id", id)
  }

  async function saveDay(next: FitnessDay) {
    setDays((list) => [...list.filter((d) => d.date !== next.date), next].sort((a, b) => a.date.localeCompare(b.date)))
    if (localMode) return
    const { error } = await supabase.from("fitness_days").upsert(
      {
        user_id: userId,
        date: next.date,
        weight_kg: next.weightKg,
        steps: next.steps,
        sport: next.sport,
        burned_kcal: next.burnedKcal,
        note: next.note,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,date" },
    )
    if (error) setNotice("No se pudo guardar el día en Supabase.")
  }

  function saveDayFromForm() {
    saveDay({
      date,
      weightKg: parseNum(weight),
      steps: parseNum(steps) != null ? Math.round(parseNum(steps) as number) : null,
      sport: sport.trim() || null,
      burnedKcal: parseNum(burned),
      note: day?.note ?? null,
    })
    setNotice("Día guardado.")
  }

  async function savePresetEdit() {
    const kcal = parseNum(foodKcal)
    const protein = parseNum(foodProtein) ?? 0
    if (!editingPresetId || !foodName.trim() || kcal == null) return
    setPresets((list) =>
      list.map((p) => (p.id === editingPresetId ? { ...p, name: foodName.trim(), kcal, protein } : p)),
    )
    if (!localMode) {
      await supabase
        .from("fitness_presets")
        .update({ name: foodName.trim(), kcal, protein, updated_at: new Date().toISOString() })
        .eq("id", editingPresetId)
    }
    setEditingPresetId(null)
    setFoodName("")
    setFoodKcal("")
    setFoodProtein("")
  }

  async function stravaFetch(path: string, method: "GET" | "POST") {
    const { data: sessionData } = await supabase.auth.getSession()
    const token = sessionData.session?.access_token
    if (!token) throw new Error("Sesión no válida.")
    const res = await fetch(path, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || "Error con Strava.")
    return json
  }

  const refreshStravaStatus = useCallback(async () => {
    try {
      const json = await stravaFetch("/api/fitness/strava/status", "GET")
      setStrava({
        configured: !!json.configured,
        connected: !!json.connected,
        lastSyncAt: json.lastSyncAt ?? null,
        error: json.error ?? null,
      })
      return json as { configured: boolean; connected: boolean; lastSyncAt: string | null }
    } catch {
      setStrava(null)
      return null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const syncStrava = useCallback(
    async (silent = false) => {
      setStravaBusy(true)
      try {
        const json = await stravaFetch("/api/fitness/strava/sync", "POST")
        const syncedDay = (json.days ?? []).find((d: { date: string }) => d.date === date)
        if (syncedDay) {
          setSport(syncedDay.sport ?? "")
          setBurned(syncedDay.burnedKcal != null ? String(syncedDay.burnedKcal) : "")
        }
        await load()
        await refreshStravaStatus()
        if (!silent) {
          setNotice(
            json.daysUpdated > 0
              ? `Strava sincronizado: ${json.activities} actividades, ${json.daysUpdated} día(s) actualizados.`
              : "Strava sincronizado: sin actividades nuevas en los últimos 14 días.",
          )
        }
      } catch (err) {
        if (!silent) setNotice(err instanceof Error ? err.message : "Error sincronizando con Strava.")
      } finally {
        setStravaBusy(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [load, refreshStravaStatus],
  )

  async function connectStrava() {
    setStravaBusy(true)
    try {
      const json = await stravaFetch("/api/fitness/strava/connect", "POST")
      if (json.url) window.location.href = json.url
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error conectando con Strava.")
      setStravaBusy(false)
    }
  }

  // Al abrir la pestaña: estado de Strava, aviso si volvemos del OAuth
  // (?strava=connected|error) y auto-sync una vez si ya está conectado,
  // para que el entreno subido a Strava aparezca sin tocar nada.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const stravaParam = params.get("strava")
    if (stravaParam === "connected") {
      setNotice("Strava conectado. Sincronizando tus actividades...")
      params.delete("strava")
      window.history.replaceState(null, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`)
    } else if (stravaParam === "error") {
      setNotice("No se pudo conectar con Strava. Inténtalo otra vez desde el botón Conectar Strava.")
      params.delete("strava")
      window.history.replaceState(null, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`)
    }
    refreshStravaStatus().then((status) => {
      if (status?.connected && !stravaAutoSynced.current) {
        stravaAutoSynced.current = true
        syncStrava(stravaParam !== "connected")
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function importIntervals() {
    try {
      const res = await fetch("/api/intervals")
      const json = await res.json()
      if (!res.ok || json.error) {
        setNotice(
          "Intervals.icu no está configurado todavía (faltan INTERVALS_ICU_API_KEY / INTERVALS_ICU_ATHLETE_ID en Vercel). De momento, pasos y deporte se ponen a mano.",
        )
        return
      }
      const todayActivities = (json.activities ?? []).filter((a: { dateISO?: string }) => a.dateISO === date)
      const burnedFromActivities = todayActivities.reduce((sum: number, a: { calories?: string }) => {
        const n = Number(String(a.calories ?? "").replace(/[^0-9.]/g, ""))
        return sum + (Number.isFinite(n) ? n : 0)
      }, 0)
      const next: FitnessDay = {
        date,
        weightKg: day?.weightKg ?? null,
        steps: typeof json.wellness?.steps === "number" ? json.wellness.steps : day?.steps ?? null,
        sport:
          todayActivities.map((a: { name?: string }) => a.name).filter(Boolean).join(" + ") || day?.sport || null,
        burnedKcal: burnedFromActivities > 0 ? Math.round(burnedFromActivities) : day?.burnedKcal ?? null,
        note: day?.note ?? null,
      }
      setSteps(next.steps != null ? String(next.steps) : "")
      setSport(next.sport ?? "")
      setBurned(next.burnedKcal != null ? String(next.burnedKcal) : "")
      await saveDay(next)
      setNotice("Datos de Intervals.icu aplicados a este día.")
    } catch {
      setNotice("No se pudo contactar con Intervals.icu.")
    }
  }

  if (!ready) return <p className="text-sm text-muted-foreground">Cargando Fitness...</p>

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <p className="rounded-lg bg-white/70 px-3 py-2 text-xs text-foreground ring-1 ring-foreground/10">{notice}</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>Hoy toca: {workout.title}</span>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-auto" />
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{workout.detail}</p>
          <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            <div className="rounded-lg bg-muted/60 px-2 py-3">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Objetivo</p>
              <p className="text-lg font-semibold">{targetKcal.toLocaleString("es-ES")} kcal</p>
            </div>
            <div className="rounded-lg bg-muted/60 px-2 py-3">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Consumido</p>
              <p className="text-lg font-semibold">{Math.round(consumedKcal).toLocaleString("es-ES")} kcal</p>
            </div>
            <div className="rounded-lg bg-muted/60 px-2 py-3">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Te queda</p>
              <p className="text-lg font-semibold">{Math.round(remainingKcal).toLocaleString("es-ES")} kcal</p>
            </div>
            <div className="rounded-lg bg-muted/60 px-2 py-3">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Proteína</p>
              <p className="text-lg font-semibold">
                {Math.round(consumedProtein)} / {FITNESS_GOALS.protein} g
              </p>
            </div>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${Math.min(100, Math.max(0, (consumedKcal / targetKcal) * 100))}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Estimación a ojo, sin pesar: la corrección real viene del peso medio semanal.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Comidas habituales</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {presets.map((preset) => (
              <div key={preset.id} className="flex items-stretch gap-1">
                <Button
                  variant="secondary"
                  className="h-auto flex-1 flex-col items-start gap-0.5 px-3 py-2 text-left"
                  onClick={() => addEntry(preset.name, preset.kcal, preset.protein)}
                >
                  <span className="text-sm font-medium">{preset.name}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {Math.round(preset.kcal)} kcal · {Math.round(preset.protein)} g prot.
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Editar ${preset.name}`}
                  onClick={() => {
                    setEditingPresetId(preset.id)
                    setFoodName(preset.name)
                    setFoodKcal(String(preset.kcal))
                    setFoodProtein(String(preset.protein))
                  }}
                >
                  <Pencil className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Input
              placeholder={editingPresetId ? "Nombre del botón" : "Comida manual"}
              value={foodName}
              onChange={(e) => setFoodName(e.target.value)}
              className="col-span-2"
            />
            <Input placeholder="kcal aprox." inputMode="decimal" value={foodKcal} onChange={(e) => setFoodKcal(e.target.value)} />
            <Input placeholder="proteína g" inputMode="decimal" value={foodProtein} onChange={(e) => setFoodProtein(e.target.value)} />
          </div>
          {editingPresetId ? (
            <div className="flex gap-2">
              <Button onClick={savePresetEdit}>Guardar botón</Button>
              <Button
                variant="outline"
                onClick={() => {
                  setEditingPresetId(null)
                  setFoodName("")
                  setFoodKcal("")
                  setFoodProtein("")
                }}
              >
                Cancelar
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              onClick={() => {
                const kcal = parseNum(foodKcal)
                if (!foodName.trim() || kcal == null) return
                addEntry(foodName.trim(), kcal, parseNum(foodProtein) ?? 0)
                setFoodName("")
                setFoodKcal("")
                setFoodProtein("")
              }}
            >
              <Plus className="size-4" /> Añadir comida estimada
            </Button>
          )}

          {todayEntries.length > 0 && (
            <ul className="flex flex-col divide-y divide-border">
              {todayEntries.map((entry) => (
                <li key={entry.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>{entry.name}</span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    {Math.round(entry.kcal)} kcal · {Math.round(entry.protein)} g
                    <Button variant="ghost" size="icon-xs" aria-label={`Borrar ${entry.name}`} onClick={() => deleteEntry(entry.id)}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="size-4" /> Peso, pasos y deporte
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><Scale className="size-3.5" /> Peso mañana (kg)</span>
              <Input inputMode="decimal" placeholder="86,0" value={weight} onChange={(e) => setWeight(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><Footprints className="size-3.5" /> Pasos</span>
              <Input inputMode="numeric" placeholder="10000" value={steps} onChange={(e) => setSteps(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Deporte hecho
              <Input placeholder="Series, pádel..." value={sport} onChange={(e) => setSport(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><Flame className="size-3.5" /> Kcal quemadas</span>
              <Input inputMode="numeric" placeholder="700" value={burned} onChange={(e) => setBurned(e.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={saveDayFromForm}>Guardar día</Button>
            {strava?.connected ? (
              <Button variant="outline" onClick={() => syncStrava()} disabled={stravaBusy}>
                {stravaBusy ? "Sincronizando..." : "Sincronizar Strava"}
              </Button>
            ) : (
              <Button variant="outline" onClick={connectStrava} disabled={stravaBusy}>
                {stravaBusy ? "Conectando..." : "Conectar Strava"}
              </Button>
            )}
            <Button variant="ghost" onClick={importIntervals}>
              Intervals.icu (opcional)
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {strava == null
              ? "Strava: comprobando conexión..."
              : !strava.configured
                ? "Strava aún no está configurado en el servidor (faltan STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET en Vercel)."
                : strava.error
                  ? strava.error
                : strava.connected
                  ? `Strava conectado${strava.lastSyncAt ? ` · última sincronización ${new Date(strava.lastSyncAt).toLocaleString("es-ES")}` : ""}. Al abrir esta pestaña se sincroniza solo; los pasos se siguen poniendo a mano.`
                  : "Conecta Strava y tus actividades rellenarán deporte y kcal quemadas automáticamente."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Semana</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="py-1 pr-2 font-medium">Día</th>
                  <th className="py-1 pr-2 font-medium">Kcal</th>
                  <th className="py-1 pr-2 font-medium">Proteína</th>
                  <th className="py-1 pr-2 font-medium">Peso</th>
                  <th className="py-1 pr-2 font-medium">Pasos</th>
                  <th className="py-1 font-medium">Deporte</th>
                </tr>
              </thead>
              <tbody>
                {week.map((d) => (
                  <tr key={d.date} className={d.date === date ? "font-semibold" : undefined}>
                    <td className="py-1 pr-2 capitalize">{dayLabel(d.date)}</td>
                    <td className="py-1 pr-2">{d.hasEntries ? Math.round(d.kcal).toLocaleString("es-ES") : "—"}</td>
                    <td className="py-1 pr-2">{d.hasEntries ? `${Math.round(d.protein)} g` : "—"}</td>
                    <td className="py-1 pr-2">{d.weightKg != null ? `${d.weightKg.toLocaleString("es-ES")} kg` : "—"}</td>
                    <td className="py-1 pr-2">{d.steps != null ? d.steps.toLocaleString("es-ES") : "—"}</td>
                    <td className="py-1">{d.sport ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            Media de peso: {avgWeight != null ? `${avgWeight.toFixed(1).replace(".", ",")} kg` : "sin datos"} · Media de
            kcal (días registrados): {avgKcal != null ? `${Math.round(avgKcal).toLocaleString("es-ES")} kcal` : "sin datos"}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
