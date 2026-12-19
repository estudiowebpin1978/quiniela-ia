import { NextRequest, NextResponse } from "next/server"
import { calcLevel, calcStreak, checkAchievements, XP_REWARDS, ACHIEVEMENTS } from "@/lib/gamification"
import { getSupabaseUrl, getSupabaseKey, sbHeaders, isAdminEmail } from "@/lib/config"
import { validateJwt } from "@/lib/auth/jwt"
import logger from "@/lib/logger"
import type { GamificationRow, AchievementRow, GamificationUpdate } from "@/lib/api/types"
import { readJsonArray } from "@/lib/json-response"

const SB_URL = getSupabaseUrl()
const SB_KEY = getSupabaseKey()
if (!SB_URL || !SB_KEY) logger.error("[gamification] Missing Supabase env vars")

async function verifyUser(req: NextRequest): Promise<string | null> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "")
  if (!token) return null
  return (await validateJwt(token))?.userId || null
}

async function getGamification(userId: string) {
  const res = await fetch(
    `${SB_URL}/rest/v1/user_gamification?user_id=eq.${userId}&limit=1`,
    { headers: { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` } }
  )
  if (!res.ok) return null
  const rows = await readJsonArray<GamificationRow>(res)
  return rows?.[0] || null
}

async function getAchievements(userId: string) {
  const res = await fetch(
    `${SB_URL}/rest/v1/user_achievements?user_id=eq.${userId}&select=achievement_id,unlocked_at`,
    { headers: { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` } }
  )
  if (!res.ok) return []
  return readJsonArray<AchievementRow>(res)
}

async function getTurnosUsed(userId: string) {
  // limit=500: sólo se usan los turnos distintos (5 turnos × sufijos), no hace
  // falta bajar el historial completo de predicciones del usuario.
  const res = await fetch(
    `${SB_URL}/rest/v1/user_predictions?user_id=eq.${userId}&select=turno&limit=500`,
    { headers: { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` } }
  )
  if (!res.ok) return new Set<string>()
  const rows = await readJsonArray<{ turno: string }>(res)
  return new Set<string>(rows.map((r) => r.turno?.replace(/\d+cifras$/, "").toLowerCase()).filter(Boolean))
}

async function upsertGamification(userId: string, data: GamificationUpdate) {
  try {
    await fetch(`${SB_URL}/rest/v1/user_gamification`, {
      method: "POST",
      headers: {
        "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}`,
        "Content-Type": "application/json", Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify({ user_id: userId, ...data, updated_at: new Date().toISOString() }),
    })
  } catch {}
}

async function insertAchievement(userId: string, achievementId: string) {
  try {
    await fetch(`${SB_URL}/rest/v1/user_achievements`, {
      method: "POST",
      headers: {
        "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}`,
        "Content-Type": "application/json", Prefer: "return=minimal",
      },
      body: JSON.stringify({ user_id: userId, achievement_id: achievementId }),
    })
  } catch {}
}

// GET: fetch gamification data
export async function GET(req: NextRequest) {
  const userId = await verifyUser(req)
  if (!userId) return NextResponse.json({ xp: 0, level: 1, streak: 0, achievements: [], newAchievements: [] })

  const gam = await getGamification(userId)
  const achRows = await getAchievements(userId)
  const unlockedIds = new Set<string>(achRows.map((a: AchievementRow) => a.achievement_id))
  const turnosUsed = await getTurnosUsed(userId)

  const xp = gam?.xp || 0
  const level = gam?.level || 1
  const streak = gam?.streak || 0

  const achievements = ACHIEVEMENTS
    .filter(a => unlockedIds.has(a.id))
    .map(a => ({
      id: a.id,
      name: a.name,
      icon: a.icon,
      desc: a.desc,
      unlocked_at: achRows.find((r: AchievementRow) => r.achievement_id === a.id)?.unlocked_at || "",
    }))

  return NextResponse.json({
    xp,
    level,
    streak,
    last_active_date: gam?.last_active_date || null,
    total_analyses: gam?.total_analyses || 0,
    total_saves: gam?.total_saves || 0,
    total_compares: gam?.total_compares || 0,
    achievements,
    newAchievements: [],
    turnosUsed: Array.from(turnosUsed),
  })
}

// POST: record activity and check achievements
export async function POST(req: NextRequest) {
  const userId = await verifyUser(req)
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) }
  const action = body.action as string
  const validActions = ["analysis", "save", "compare", "premium"]
  if (!validActions.includes(action)) {
    return NextResponse.json({ error: "Acción inválida" }, { status: 400 })
  }
  const turno = body.turno as string | undefined

  // Get current state
  let gam = await getGamification(userId)
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" })

  if (!gam) {
    // First time — create
    gam = { xp: 0, level: 1, streak: 0, last_active_date: null, total_analyses: 0, total_saves: 0, total_compares: 0 }
  }

  // Calculate streak
  const { streak: newStreak, isNewDay } = calcStreak(gam.streak, gam.last_active_date)

  // Calculate XP
  let xpGain = 0
  if (action === "analysis") xpGain = XP_REWARDS.analysis
  else if (action === "save") xpGain = XP_REWARDS.save
  else if (action === "compare") xpGain = XP_REWARDS.compare
  else if (action === "premium") xpGain = 150

  if (isNewDay && gam.last_active_date) xpGain += XP_REWARDS.streak_bonus

  const newXP = gam.xp + xpGain
  const newLevel = calcLevel(newXP)

  // Update counters
  const updates: GamificationUpdate = {
    xp: newXP,
    level: newLevel,
    streak: newStreak,
    last_active_date: today,
  }
  if (action === "analysis") updates.total_analyses = (gam.total_analyses || 0) + 1
  if (action === "save") updates.total_saves = (gam.total_saves || 0) + 1
  if (action === "compare") updates.total_compares = (gam.total_compares || 0) + 1

  await upsertGamification(userId, updates)

  // Check achievements
  const turnosUsed = await getTurnosUsed(userId)
  if (turno) turnosUsed.add(turno.toLowerCase().replace(/\d+cifras$/, ""))

  const achRows = await getAchievements(userId)
  const unlockedIds = new Set<string>(achRows.map((a: AchievementRow) => a.achievement_id))

  const gamData = {
    ...gam,
    ...updates,
    streak: newStreak,
    total_analyses: updates.total_analyses || gam.total_analyses,
    total_saves: updates.total_saves || gam.total_saves,
    total_compares: updates.total_compares || gam.total_compares,
    achievements: [],
    newAchievements: [],
  }

  const newUnlocks = checkAchievements(gamData, unlockedIds, turnosUsed)

  // Handle premium achievement
  if (action === "premium" && !unlockedIds.has("premium_user")) {
    newUnlocks.push({ id: "premium_user", xp: 150 })
  }

  for (const unlock of newUnlocks) {
    await insertAchievement(userId, unlock.id)
  }

  const newAchievementDetails = newUnlocks.map(u => {
    const ach = ACHIEVEMENTS.find(a => a.id === u.id)!
    return { id: ach.id, name: ach.name, icon: ach.icon, desc: ach.desc, xp: ach.xp }
  })

  return NextResponse.json({
    xp: newXP,
    level: newLevel,
    streak: newStreak,
    xpGain,
    newAchievements: newAchievementDetails,
  })
}
