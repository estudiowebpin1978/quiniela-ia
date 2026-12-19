import { NextRequest, NextResponse } from "next/server";
import logger from "@/lib/logger";
import { validateJwt } from "@/lib/auth/jwt";
import { readJsonArray } from "@/lib/json-response";

const SB = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/"/g, "").trim() || "";
const SK = process.env.SUPABASE_SERVICE_ROLE_KEY?.replace(/"/g, "").trim() || process.env.SUPABASE_SERVICE_KEY?.replace(/"/g, "").trim() || "";

const TURNOS_VALIDOS = ["Previa", "Primera", "Matutina", "Vespertina", "Nocturna"]
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

async function verifyUser(req: NextRequest): Promise<boolean> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "")
  if (!token) return false
  return (await validateJwt(token)) !== null
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!SB || !SK) {
    return NextResponse.json({ error: "Configuración incompleta" }, { status: 500 });
  }

  if (!await verifyUser(req)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const searchParams = new URL(req.url).searchParams;
  const predictions = searchParams.get("predictions");

  if (!predictions) {
    return NextResponse.json({ error: "Faltan predicciones" }, { status: 400 });
  }

  // Límite de trabajo por request: el array lo manda el cliente y antes se
  // disparaba un fetch a Supabase por ítem, todos en paralelo (fan-out sin
  // tope → ráfaga de conexiones y posible abuso con un JSON enorme).
  const MAX_PREDICCIONES = 100;
  const CONCURRENCIA = 8;

  let preds: { fecha?: string; turno?: string; numeros?: string[]; resultado?: string[]; aciertos?: { numero: string; puesto: number }[]; acerto?: boolean }[] = [];
  try {
    const parsed = JSON.parse(predictions);
    if (!Array.isArray(parsed)) return NextResponse.json({ error: "Invalid predictions format" }, { status: 400 });
    preds = parsed.slice(0, MAX_PREDICCIONES);
  } catch {
    return NextResponse.json({ error: "Invalid predictions format" }, { status: 400 });
  }

  const actualizadas: typeof preds = new Array(preds.length);
  let siguiente = 0;
  const trabajador = async () => {
    for (;;) {
      const i = siguiente++;
      if (i >= preds.length) return;
      const p = preds[i];
      actualizadas[i] = await verificarPrediccion(p);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCIA, preds.length) }, trabajador));

  return NextResponse.json({ predictions: actualizadas });
}

async function verificarPrediccion(p: { fecha?: string; turno?: string; numeros?: string[]; resultado?: string[]; aciertos?: { numero: string; puesto: number }[]; acerto?: boolean }) {
  if (p.resultado && p.resultado.length) return p;

  // Validate inputs
  if (!p.fecha || !DATE_RE.test(p.fecha)) return p;
  if (!p.turno || !TURNOS_VALIDOS.includes(p.turno)) return p;

  try {
    const res = await fetch(
      `${SB}/rest/v1/draws?date=eq.${encodeURIComponent(p.fecha)}&turno=eq.${encodeURIComponent(p.turno)}&select=numbers&limit=1`,
      {
        headers: { "apikey": SK, "Authorization": `Bearer ${SK}` },
      }
    );
    const rows = await readJsonArray<{ numbers?: number[] }>(res);

    if (rows?.[0]?.numbers) {
      const nums = rows[0].numbers.map((n: number) =>
        String(Number(n) % 100).padStart(2, "0")
      );
      const aciertos = (p.numeros || [])
        .filter((n: string) => nums.includes(n))
        .map((n: string) => ({ numero: n, puesto: nums.indexOf(n) + 1 }));
      return { ...p, resultado: nums, aciertos, acerto: aciertos.length > 0 };
    }
  } catch (e) {
    logger.error("Error verificando:", { fecha: p.fecha, turno: p.turno, error: String(e) });
  }
  return p;
}
