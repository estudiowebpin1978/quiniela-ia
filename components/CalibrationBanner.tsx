/**
 * Banner de honestidad estadística y calibración (Brier score).
 * Muestra al usuario que el modelo está calibrado, no garantiza acierto.
 * El score Brier es un error métrico, no una probabilidad de ganar.
 */
export default function CalibrationBanner({ score, sampleSize, date }: { score: number | null; sampleSize: number; date?: string }) {
  const pct = score !== null ? Math.max(0, Math.round(100 - (score * 400))) : null
  const scoreInterpretation = score !== null
    ? `error Brier lower es mejor (0 = perfecto, 1 = al azar). Tu score: ${score.toFixed(3)}`
    : "— sin datos suficientes"
  return (
    <div style={{ background: "linear-gradient(90deg,rgba(245,158,11,.12),rgba(34,197,94,.08))", border: "1px solid rgba(245,158,11,.25)", borderRadius: 12, padding: 14, marginBottom: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: "#f59e0b", marginBottom: 6 }}>📊 Honestidad estadística</div>
      <div style={{ fontSize: 12, color: "#cbd5e1", lineHeight: 1.6 }}>
        <strong>Brier score:</strong> {scoreInterpretation}{" "}
        <strong>Muestra:</strong> {sampleSize} predicciones verificadas{" "}
        {pct !== null && `· error traducido a rango [0-100]: ${pct}% (conceptual, no es probabilidad de acierto)`}{" "}
        <span style={{ color: "#94a3b8", marginLeft: 4 }}>
          — Cada sorteo es independiente; el score mide el error del modelo, no aumenta probabilidad matemática. Este modelo mide su error honestamente y optimiza valor esperado evitando división de pozo.
        </span>
      </div>
    </div>
  )
}
