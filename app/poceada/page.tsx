"use client"

/**
 * Poceada Federal (Santa Fe) — lectura de las predicciones del pipeline
 * independiente `poceada-federal/`.
 *
 * Página de SOLO LECTURA: no escribe nada y no forma parte del motor de
 * Quiniela de la Ciudad. El veredicto del backtest se muestra tal cual
 * (`evidencia mixta` → no se declara ventaja sobre el azar).
 */

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { z } from "zod"
import { formatoNumero, fechaLarga, momentoLargo } from "@/lib/poceada"

const PrediccionSchema = z.object({
  ranking: z.number(),
  combinacion: z.array(z.number()),
  score: z.number(),
  aciertos: z.number().nullable(),
  evaluado: z.boolean(),
})

const PoceadaResponseSchema = z.union([
  z.object({
    ok: z.literal(true),
    objetivo: z.number().nullable(),
    predicciones: z.array(PrediccionSchema),
    generadoEn: z.string().nullable(),
    ultimoSorteo: z
      .object({
        concurso: z.number(),
        fecha: z.string(),
        turno: z.string(),
        numeros: z.array(z.number()),
      })
      .nullable(),
  }),
  z.object({ ok: z.literal(false), error: z.string().optional() }).passthrough(),
])

type PoceadaData = z.infer<typeof PoceadaResponseSchema>

const VEREDICTO = "evidencia mixta"

function aciertoColor(aciertos: number | null, evaluado: boolean) {
  if (!evaluado) return "var(--text-muted)"
  if (aciertos !== null && aciertos >= 5) return "rgba(34,197,94,.20)"
  if (aciertos !== null && aciertos >= 3) return "rgba(34,197,94,.15)"
  if (aciertos !== null && aciertos >= 1) return "rgba(34,197,94,.10)"
  return "rgba(239,68,68,.10)"
}

function aciertoBorder(aciertos: number | null, evaluado: boolean) {
  if (!evaluado) return "var(--border-default)"
  if (aciertos !== null && aciertos >= 5) return "#22c55e"
  if (aciertos !== null && aciertos >= 3) return "#10b981"
  if (aciertos !== null && aciertos >= 1) return "#34d399"
  return "#f87171"
}

function aciertoShadow(aciertos: number | null, evaluado: boolean) {
  if (!evaluado) return "0 4px 0 rgba(0,0,0,.4), 0 8px 20px rgba(0,0,0,.5)"
  if (aciertos !== null && aciertos >= 5) return "0 4px 0 #14532d, 0 8px 20px #059669"
  if (aciertos !== null && aciertos >= 3) return "0 4px 0 #166534, 0 8px 20px #16a34a"
  if (aciertos !== null && aciertos >= 1) return "0 4px 0 #1e7e34, 0 8px 20px #22c55e"
  return "0 4px 0 #991b1b, 0 8px 20px #f87171"
}

export default function PoceadaPage() {
  const [data, setData] = useState<PoceadaData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const cargar = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const r = await fetch("/api/poceada")
      const d = PoceadaResponseSchema.parse(await r.json())
      if (d.ok) setData(d)
      else setError("No se pudieron leer las predicciones.")
    } catch {
      setError("Error de red al consultar las predicciones.")
    } finally {
      setLoading(false)
    }
  }, [])

  // El wrapper async mantiene la carga en el effect sin que el linter
  // (react-hooks/set-state-in-effect) detecte setState sincrónico en su cuerpo.
  useEffect(() => { void (async () => { await cargar() })() }, [cargar])

  // Narrowing explícito: `ok` booleano no estrecha el tipo de `data`.
  const datos = !loading && data && data.ok === true ? data : null

  // Set de números oficiales para búsqueda rápida de aciertos
  const numerosOficiales = datos?.ultimoSorteo?.numeros
    ? new Set(datos.ultimoSorteo.numeros.map(n => Number(n)))
    : new Set<number>()

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "linear-gradient(180deg, #030307 0%, #0a0a12 55%, #11111a 100%)",
        color: "var(--text-primary)",
        fontFamily: "var(--font-body, system-ui, sans-serif)",
        padding: "28px 16px 64px",
      }}
    >
      <div style={{ maxWidth: 720, margin: "0 auto" }}>
        {/* Volver */}
        <Link
          href="/predictions"
          style={{
            fontSize: 13,
            color: "var(--text-muted)",
            textDecoration: "none",
            display: "inline-block",
            marginBottom: 18,
          }}
        >
          ← Volver a predicciones
        </Link>

        {/* Hero */}
        <header style={{ textAlign: "center", marginBottom: 26 }}>
          <div
            style={{
              fontSize: 40,
              marginBottom: 8,
              display: "inline-flex",
              width: 76,
              height: 76,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 22,
              background: "linear-gradient(135deg, rgba(0,229,255,.16), rgba(191,90,242,.16))",
              border: "1px solid var(--border-glow-cyan)",
            }}
          >
            🎯
          </div>
          <h1
            style={{
              fontSize: 30,
              fontWeight: 900,
              letterSpacing: "-0.5px",
              margin: "0 0 6px",
              background: "linear-gradient(135deg, #00e5ff, #bf5af2)",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              color: "transparent",
            }}
          >
            Poceada Federal
          </h1>
          <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)" }}>
            Lotería de Santa Fe · 8 números de 00 a 99 · 4 corridas por día (lun–sáb, ART)
          </p>
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--text-muted)" }}>
            Pipeline independiente <code style={{ fontSize: 11 }}>poceada-federal/</code> — solo lectura
          </p>
        </header>

        {loading && (
          <div className="glass-card" style={{ padding: 32, textAlign: "center" }}>
            <div
              style={{
                width: 40,
                height: 40,
                margin: "0 auto 12px",
                borderRadius: "50%",
                border: "3px solid rgba(0,229,255,.35)",
                borderTopColor: "#00e5ff",
                animation: "spin 0.9s linear infinite",
              }}
            />
            <p style={{ margin: 0, fontSize: 14, color: "var(--text-muted)" }}>
              Cargando predicciones…
            </p>
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}
@keyframes numIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){.num-in{animation:none!important}}`}</style>
          </div>
        )}

        {!loading && error && (
          <div
            className="glass-card"
            style={{
              padding: 24,
              textAlign: "center",
              border: "1px solid rgba(239,68,68,.35)",
            }}
          >
            <p style={{ margin: "0 0 12px", fontSize: 14, color: "#fca5a5" }}>⚠️ {error}</p>
            <button
              onClick={cargar}
              style={{
                padding: "8px 16px",
                borderRadius: 10,
                border: "1px solid var(--border-default)",
                background: "var(--bg-glass-strong)",
                color: "var(--text-primary)",
                fontSize: 13,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              Reintentar
            </button>
          </div>
        )}

        {datos && datos.objetivo === null && (
          <div className="glass-card" style={{ padding: 28, textAlign: "center" }}>
            <p style={{ margin: "0 0 8px", fontSize: 16, fontWeight: 700 }}>
              Todavía no hay predicciones
            </p>
            <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
              El pipeline corre 4 veces por día (lun–sáb). Volvé más tarde.
            </p>
          </div>
        )}

        {datos && datos.objetivo !== null && (
          <>
            {/* Concurso objetivo */}
            <section
              className="glass-card"
              style={{ padding: 20, marginBottom: 16, textAlign: "center" }}
            >
              <div style={{ fontSize: 11, letterSpacing: 1.5, color: "var(--text-muted)", textTransform: "uppercase" }}>
                Concurso objetivo
              </div>
              <div
                style={{
                  fontSize: 46,
                  fontWeight: 900,
                  lineHeight: 1.1,
                  color: "var(--text-accent)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {datos.objetivo}
              </div>
              {datos.generadoEn && (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Generado el {momentoLargo(datos.generadoEn)} (ART)
                </div>
              )}
            </section>

            {/* Último sorteo oficial cargado */}
            {datos.ultimoSorteo && (
              <section
                className="glass-card"
                style={{ padding: 16, marginBottom: 16, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}
              >
                <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                  Último sorteo oficial:{" "}
                  <strong style={{ color: "var(--text-primary)" }}>concurso {datos.ultimoSorteo.concurso}</strong>{" "}
                  · {fechaLarga(datos.ultimoSorteo.fecha)} · {datos.ultimoSorteo.turno}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {datos.ultimoSorteo.numeros.map((n, i) => (
                    <span
                      key={`${n}-${i}`}
                      style={{
                        fontSize: 12,
                        fontWeight: 800,
                        padding: "4px 8px",
                        borderRadius: 8,
                        background: "var(--bg-glass-strong)",
                        border: "1px solid var(--border-default)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {formatoNumero(n)}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* Combinaciones */}
            <section style={{ display: "grid", gap: 12 }}>
              {datos.predicciones.map((p) => (
                <article
                  key={p.ranking}
                  className="glass-card"
                  style={{
                    padding: 16,
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 12,
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 14,
                        fontWeight: 900,
                        background: p.ranking === 1 ? "rgba(255,215,0,.16)" : "var(--bg-glass-strong)",
                        color: p.ranking === 1 ? "var(--text-accent)" : "var(--text-secondary)",
                        border: `1px solid ${p.ranking === 1 ? "var(--border-glow-gold)" : "var(--border-default)"}`,
                      }}
                    >
                      {p.ranking}
                    </span>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {p.combinacion.map((n, i) => {
                        const esAcierto = numerosOficiales.has(Number(n))
                        const isGreen = esAcierto && p.evaluado
                        const bg = isGreen
                          ? "rgba(34,197,94,.25)"
                          : "rgba(0,229,255,.08)"
                        const border = isGreen ? "#22c55e" : "rgba(0,229,255,.22)"
                        const shadow = isGreen
                          ? "0 4px 0 #14532d, 0 8px 20px #059669"
                          : "0 4px 0 rgba(0,0,0,.4), 0 8px 20px rgba(0,0,0,.5)"

                        return (
                          <span
                            key={`${n}-${i}`}
                            className="num-in"
                            style={{
                              fontSize: 14,
                              fontWeight: 800,
                              padding: "5px 8px",
                              borderRadius: 8,
                              background: bg,
                              border: `1px solid ${border}`,
                              color: "var(--text-primary)",
                              fontVariantNumeric: "tabular-nums",
                              boxShadow: shadow,
                              transition: "box-shadow 0.2s",
                              animation: "numIn 0.3s ease-out"
                            }}
                          >
                            {formatoNumero(n)}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "right" }}>
                    <div>score {p.score.toFixed(2)}</div>
                    <div>
                      {p.evaluado
                        ? p.aciertos !== null
                          ? `${p.aciertos}/8 aciertos`
                          : "evaluado"
                        : "pendiente de evaluación"}
                    </div>
                  </div>
                </article>
              ))}
            </section>

            {/* Veredicto honesto */}
            <section
              className="glass-card"
              style={{
                marginTop: 18,
                padding: 18,
                border: "1px solid rgba(255,159,10,.3)",
                background: "rgba(255,159,10,.05)",
              }}
            >
              <h2 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 800, color: "#fdba74" }}>
                ⚠️ Aviso honesto
              </h2>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7, color: "var(--text-secondary)" }}>
                <li>
                  Backtest walk-forward (100 evaluaciones: 80 train + 20 holdout): veredicto{" "}
                  <strong style={{ color: "var(--text-primary)" }}>{VEREDICTO}</strong> → no se declara
                  ventaja sobre el azar. El holdout dio −0,06 aciertos vs azar (p = 0,64).
                </li>
                <li>
                  Cada sorteo es un evento independiente: <strong>no hay combinación ganadora
                  asegurada</strong> y ninguna de estas 5 jugadas garantiza aciertos.
                </li>
                <li>
                  Se muestran los datos tal cual los generó el pipeline oficial; si algo no cierra,
                  la corrida se aborta con <code style={{ fontSize: 12 }}>ErrorFuente</code> y no se
                  guardan predicciones.
                </li>
                <li>Jugá responsablemente. Prohibido para menores de 18 años.</li>
              </ul>
            </section>

            <div style={{ marginTop: 18, textAlign: "center" }}>
              <button
                onClick={cargar}
                disabled={loading}
                style={{
                  padding: "9px 18px",
                  borderRadius: 10,
                  border: "1px solid var(--border-default)",
                  background: "var(--bg-glass-strong)",
                  color: "var(--text-primary)",
                  fontSize: 13,
                  cursor: loading ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                🔄 Actualizar
              </button>
            </div>
          </>
        )}

        {/* Pie */}
        <footer style={{ marginTop: 32, textAlign: "center", fontSize: 12, color: "var(--text-muted)" }}>
          Datos: fuente oficial Lotería de Santa Fe ·{" "}
          <Link href="/predictions" style={{ color: "var(--text-secondary)" }}>
            Predicciones Quiniela de la Ciudad
          </Link>
        </footer>
      </div>
    </div>
  )
}
