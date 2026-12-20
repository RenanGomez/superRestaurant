"use client";

import type { CaptureAssignmentCandidateV1 } from "@super-restaurant/shared-types";
import { Field } from "../../../components/field-hint";
import { uiButton } from "../../../lib/ui-classes";

const panel = "rounded-xl border border-border bg-surface p-4 sm:p-5";
const button = uiButton();
const input = "min-h-11 rounded-lg border border-border bg-bg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent";

export function CaptureTransfer({ assignmentCandidates, locked, transferTarget, transferConfirmed, setTransferTarget,
  setTransferConfirmed, holdCapture, transferCapture }: {
  assignmentCandidates: readonly CaptureAssignmentCandidateV1[];
  locked: boolean;
  transferTarget: string;
  transferConfirmed: boolean;
  setTransferTarget: (value: string) => void;
  setTransferConfirmed: (value: boolean) => void;
  holdCapture: () => void;
  transferCapture: () => void;
}) {
  return <section className={panel} data-testid="capture-transfer">
    <h2 className="font-heading text-lg font-semibold">Pasar la captura a otro operador</h2>
    <p className="mt-1 text-sm text-text-muted">El otro operador la verá en su bandeja y podrá continuar donde la dejaste.</p>
    {assignmentCandidates.length === 0 ? <div className="mt-3 flex flex-wrap items-center gap-3">
        <p className="text-sm">Nadie más de esta sucursal tiene sesión activa ahora. Puedes dejarla en espera y otro operador la retomará desde la bandeja.</p>
        <button type="button" className={button} disabled={locked} onClick={holdCapture}>Guardar para después</button>
      </div>
      : <div className="mt-3 grid gap-3">
        <Field className="grid gap-1 text-sm" hint="Operador que continuará esta captura; tú dejarás de poder editarla." id="capture-transfer-target" label="Operador destino">{() => <><select id="capture-transfer-target" className={input} value={transferTarget}
            onChange={(event) => { setTransferTarget(event.target.value); setTransferConfirmed(false); }} disabled={locked}>
            <option value="">Selecciona un operador</option>
            {assignmentCandidates.map((candidate) => <option key={candidate.membershipId} value={candidate.membershipId}>
              {candidate.displayLabel} · {candidate.roles.join(", ")}
            </option>)}
          </select>
        </>}</Field>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="min-h-5 min-w-5 shrink-0 focus-visible:outline-2 focus-visible:outline-accent"
          checked={transferConfirmed} onChange={(event) => setTransferConfirmed(event.target.checked)} disabled={locked || transferTarget === ""} />
          Confirmo que el operador seleccionado continuará esta captura y dejaré de poder editarla.
        </label>
        <button type="button" className={button} onClick={transferCapture}
          disabled={locked || transferTarget === "" || !transferConfirmed}>Transferir de forma segura</button>
      </div>}
  </section>;
}
