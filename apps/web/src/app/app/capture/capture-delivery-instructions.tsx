"use client";

import type { CaptureDeliveryInstructionSuggestionV1 } from "@super-restaurant/shared-types";
import { FieldLabel } from "../../../components/field-hint";
import { uiButton } from "../../../lib/ui-classes";

const panel = "rounded-xl border border-border bg-surface p-4 sm:p-5";
const button = uiButton();
const input = "min-h-11 rounded-lg border border-border bg-bg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent";

export function CaptureDeliveryInstructions({ suggestions, locked, instructions, feedback, onChange, onBlur, onRetry }: {
  suggestions: readonly CaptureDeliveryInstructionSuggestionV1[];
  locked: boolean;
  instructions: string;
  feedback: string | undefined;
  onChange: (value: string) => void;
  onBlur: () => void;
  onRetry: () => void;
}) {
  return <section className={panel}>
    <h2 className="font-heading text-lg font-semibold">Entrega · instrucciones</h2>
    <p className="mt-1 text-sm text-text-muted">Se guardan en esta captura; nunca modifican la dirección del cliente ni se heredan automáticamente.</p>
    {suggestions.length > 0 && <div className="mt-3 rounded-lg border border-border bg-bg p-3">
      <p className="text-sm font-semibold">Usadas antes por este cliente en esta sucursal</p>
      <p className="mt-1 text-xs text-text-muted">Últimos 180 días, máximo cinco. Elige una para copiarla; no se aplica ni guarda sola.</p>
      <ul className="mt-2 grid gap-2">{suggestions.map((suggestion) => <li key={suggestion.deliveryInstructions}>
        <button type="button" className={`${button} w-full text-left`} disabled={locked}
          onClick={() => onChange(suggestion.deliveryInstructions)}>
          <span className="block">{suggestion.deliveryInstructions}</span>
          <span className="block text-xs text-text-muted">Usada {suggestion.usageCount} {suggestion.usageCount === 1 ? "vez" : "veces"} · última {suggestion.lastUsedAt.slice(0, 10)}</span>
        </button>
      </li>)}</ul>
    </div>}
    <div className="mt-3 grid gap-3">
      <FieldLabel htmlFor="capture-delivery-instructions" hint="Notas para el repartidor: portón, timbre, a quién preguntar. Se imprimen en la hoja de entrega." label="Indicaciones opcionales" />
      <textarea id="capture-delivery-instructions" maxLength={500} rows={3} className={`${input} min-h-24 resize-y`}
        value={instructions} onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur} disabled={locked} placeholder="Ej. Tocar dos veces; no dejar con vigilancia" />
      <div className="flex items-center justify-between gap-3"><span className="text-xs text-text-muted">{instructions.length}/500</span>
        <span role="status" className="text-sm text-text-muted">{feedback === "saving" ? "Guardando…" : feedback === "saved" ? "Guardado" : "Se guardan solas"}</span></div>
      {feedback !== undefined && feedback !== "saving" && feedback !== "saved" && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-sm">{feedback}</p>
        <button type="button" className={button} disabled={locked} onClick={onRetry}>Reintentar</button></div>}
    </div>
  </section>;
}
