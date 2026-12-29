"use client";

import type { DiningLayoutV1, DiningTableV1 } from "@super-restaurant/shared-types";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject, type UIEvent } from "react";
import { createPortal } from "react-dom";

import { Field, FieldHint } from "../../components/field-hint";
import { PlanZoomControls } from "../../components/plan-zoom-controls";
import { applyDraftShape, draftFromTable, draftIsStale, mergeByVersion, validateTableDetails, type TableDraft, type TableGeometry } from "../../lib/dining-editor";
import { applyPlanOutcome, clampPlanMove, commitPlanMove, layoutAttemptKey, movePlanTable, panelChanges, panelLayout, pendingMoveIds, planSaveCommands, rebasePlanMove, rebaseVersion, withoutMove, type PlanDraft } from "../../lib/plan-draft";
import { clampPan, clampTablePosition, firstFreeSlot, moveTableByKeyboard, resizeSquareCells, resizeTableCells, savedTablePosition, type TablePosition } from "../../lib/table-position";
import { tableShapeClass } from "../../lib/table-shape";
import { setUnsavedChanges } from "../../lib/unsaved-changes";
import { createDiningTableAction, saveDiningTableLayoutAction, updateDiningTableDetailsAction, type DiningActionResult } from "./actions";

type Zone = DiningLayoutV1["zones"][number];
type Geometry = TableGeometry;
interface Attempt { readonly eventId: string; readonly idempotencyKey: string; readonly occurredAt: string }
type StatusKind = "saved" | "conflict" | "error";
interface Status { readonly tableId: string; readonly kind: StatusKind; readonly text: string }
/** Panel draft: size and details of the ONE selected table (the position of a created table lives in the plan draft); a new table (isNew) only exists here until «Guardar cambios». */
interface Edit { readonly tableId: string; readonly isNew: boolean; readonly baseVersion: number; readonly draft: TableDraft }
/** What the plan draws for a table: `draft` is the panel draft, `view` is what is drawn (panel size with the pending plan position), or a table that does not exist yet. */
interface Entry { readonly tableId: string; readonly isNew: boolean; readonly saved: DiningTableV1 | undefined; readonly draft: TableDraft; readonly view: TableDraft; readonly pending: boolean }
interface PlanIssue { readonly tableId: string; readonly text: string }

const SAVED_VISIBLE_MS = 3000;
const CONFLICT_TEXT = "La mesa cambió en otro dispositivo; se recargó.";
const compactBase = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const button = `${compactBase} border-border bg-surface text-text hover:bg-bg`;
const primary = `${compactBase} border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] text-white hover:bg-[oklch(33%_0.08_205)]`;
const outlinePrimary = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[oklch(42%_0.09_205)] bg-surface px-3 text-xs font-semibold text-[oklch(35%_0.075_205)] transition-colors hover:bg-[oklch(95%_0.025_205)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const input = "mt-1.5 min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent lg:min-h-11";
const shapeButton = "relative flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const shapeSelected = `${shapeButton} border-[oklch(42%_0.09_205)] bg-[oklch(95%_0.025_205)] text-[oklch(35%_0.075_205)]`;
const shapeIdle = `${shapeButton} border-border bg-surface text-text hover:bg-bg`;
const editorTableBase = "relative z-10 flex min-h-0 min-w-0 flex-col items-center justify-center overflow-hidden p-1 text-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";
const editorTableIdle = `${editorTableBase} border-2 border-[oklch(35%_0.08_205)] bg-[oklch(95%_0.025_220)] text-text`;
const editorTableSelected = `${editorTableBase} border-[3px] border-[oklch(32%_0.075_205)] bg-[oklch(93%_0.03_220)] text-text`;
const shapeOptions = [
  { value: "square", label: "Cuadrada" },
  { value: "round", label: "Redonda" },
  { value: "rectangle", label: "Ovalada" },
] as const;

function ShapePreview({ shape }: { readonly shape: string }): ReactNode {
  if (shape === "round") return <span aria-hidden="true" className="h-7 w-7 rounded-full border-2 border-current" />;
  if (shape === "rectangle") return <span aria-hidden="true" className="h-5 w-9 rounded-full border-2 border-current" />;
  return <span aria-hidden="true" className="h-7 w-7 rounded-sm border-2 border-current" />;
}

function SlidersIcon(): ReactNode {
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4" /><circle cx="16" cy="6" r="2" /><circle cx="8" cy="12" r="2" /><circle cx="14" cy="18" r="2" /></svg>;
}

function AlertCircleIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>;
}

function PlusMinusIcon({ plus }: { readonly plus: boolean }): ReactNode {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d={plus ? "M12 5v14M5 12h14" : "M5 12h14"} /></svg>;
}

function MouseIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="3" width="12" height="18" rx="6" /><path d="M12 7v4" /></svg>;
}

function CheckBadgeIcon(): ReactNode {
  return <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg>;
}

function PlusIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>;
}

function newAttempt(): Attempt {
  return { eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), occurredAt: new Date().toISOString() };
}

function cellStep(canvas: HTMLDivElement): { x: number; y: number } {
  const style = getComputedStyle(canvas);
  return { x: Number.parseFloat(style.gridTemplateColumns) + Number.parseFloat(style.columnGap), y: Number.parseFloat(style.gridTemplateRows) + Number.parseFloat(style.rowGap) };
}

function geometryOf(draft: TableDraft): Geometry {
  return { ...savedTablePosition({ x: draft.x, y: draft.y }, draft.width, draft.height), width: draft.width, height: draft.height };
}

function snapped(draft: TableDraft): TableDraft { return { ...draft, ...geometryOf(draft) }; }

function failureText(error: Exclude<DiningActionResult, { ok: true }>["error"]): string {
  return error === "denied" ? "Tu rol o sesión ya no permite editar el plano."
    : error === "invalid" ? "Los datos no son válidos; revísalos e inténtalo de nuevo."
    : "No se pudo guardar. Se conservaron tus cambios; inténtalo de nuevo.";
}

export function DiningZone({ zone, canManage, onStateChange, onRegister }: {
  readonly zone: Zone;
  readonly canManage: boolean;
  readonly onStateChange?: (zoneId: string, state: { readonly pending: number; readonly saving: boolean }) => void;
  readonly onRegister?: (zoneId: string, controller: { readonly save: () => void; readonly cancel: () => void }) => void;
}): ReactNode {
  const router = useRouter();
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const panDrag = useRef<{ pointerId: number; clientX: number; clientY: number; start: TablePosition } | null>(null);
  const [pan, setPan] = useState<TablePosition>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(100);
  const [panning, setPanning] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tables, setTables] = useState<Readonly<Record<string, DiningTableV1>>>(() => mergeByVersion({}, zone.tables));
  const [createdIds, setCreatedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [edit, setEdit] = useState<Edit | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [plan, setPlan] = useState<PlanDraft>({});
  const [planSaving, setPlanSaving] = useState(false);
  const [planIssues, setPlanIssues] = useState<readonly PlanIssue[]>([]);
  const busy = saving || planSaving;

  const tablesRef = useRef(tables);
  const attempts = useRef(new Map<string, Attempt>());

  // A refreshed server snapshot replaces a local table only when its version is newer.
  const merged = mergeByVersion(tables, zone.tables, createdIds);
  if (merged !== tables) setTables(merged);
  const list = Object.values(merged);
  useEffect(() => { tablesRef.current = merged; });
  useEffect(() => {
    if (createdIds.size === 0 || !zone.tables.some((table) => createdIds.has(table.tableId))) return;
    setCreatedIds((current) => new Set([...current].filter((id) => !zone.tables.some((table) => table.tableId === id))));
  }, [zone.tables, createdIds]);

  const pendingIds = pendingMoveIds(plan, merged);
  useEffect(() => {
    onStateChange?.(zone.zoneId, { pending: pendingIds.length, saving: planSaving });
  }, [onStateChange, zone.zoneId, pendingIds.length, planSaving]);
  useEffect(() => {
    onRegister?.(zone.zoneId, { save: () => void savePlan(), cancel: cancelPlan });
  });
  const entries: Entry[] = list.map((table) => {
    const draft = edit?.tableId === table.tableId && !edit.isNew ? edit.draft : draftFromTable(table);
    const move = pendingIds.includes(table.tableId) ? plan[table.tableId] : undefined;
    return { tableId: table.tableId, isNew: false, saved: table, draft, view: { ...draft, x: move?.x ?? table.layout.x, y: move?.y ?? table.layout.y }, pending: move !== undefined };
  });
  if (edit?.isNew) entries.push({ tableId: edit.tableId, isNew: true, saved: undefined, draft: edit.draft, view: edit.draft, pending: false });
  const selected = selectedId === null ? undefined : entries.find((entry) => entry.tableId === selectedId);
  const editedSaved = edit === null || edit.isNew ? undefined : merged[edit.tableId];
  const changes = edit === null ? undefined : edit.isNew ? { layout: true, details: true } : editedSaved === undefined ? undefined : panelChanges(editedSaved, edit.draft);
  const dirty = edit !== null && changes !== undefined && (changes.layout || changes.details);
  const hasPendingEdits = dirty || pendingIds.length > 0;
  useEffect(() => {
    setUnsavedChanges("dining-zone", hasPendingEdits);
    return () => setUnsavedChanges("dining-zone", false);
  }, [hasPendingEdits]);
  const blockedBy = edit === null ? "" : (edit.draft.name.trim() === "" ? editedSaved?.name ?? "la mesa" : edit.draft.name.trim());

  function applyServerTable(table: DiningTableV1): void {
    tablesRef.current = { ...tablesRef.current, [table.tableId]: table };
    setTables(tablesRef.current);
  }
  function report(next: Status | null): void {
    setStatus(next);
    if (next?.kind === "saved") setTimeout(() => setStatus((current) => current === next ? null : current), SAVED_VISIBLE_MS);
  }
  function clearFeedback(): void { setProblem(null); setBlocked(null); setStatus(null); }

  /** Selection never discards a draft: with unsaved changes the panel asks to save or cancel first. */
  function select(tableId: string): boolean {
    if (tableId === selectedId) return true;
    if (dirty) { setBlocked(`Guarda o cancela los cambios de ${blockedBy} antes de continuar.`); return false; }
    setEdit(null);
    setSelectedId(tableId);
    clearFeedback();
    return true;
  }
  function canStartNew(): boolean {
    if (!dirty) return true;
    setBlocked(`Guarda o cancela los cambios de ${blockedBy} antes de continuar.`);
    return false;
  }
  function setDraft(entry: Entry, draft: TableDraft): void {
    if (busy) return;
    const baseVersion = entry.isNew ? 0 : edit?.tableId === entry.tableId ? edit.baseVersion : entry.saved?.version ?? 0;
    setEdit({ tableId: entry.tableId, isNew: entry.isNew, baseVersion, draft });
    setProblem(null);
    setStatus(null);
  }

  /** Dragging or arrows: a created table accumulates in the plan draft; a new table moves inside its own panel draft. */
  function move(entry: Entry, position: TablePosition): void {
    if (busy) return;
    if (entry.isNew || entry.saved === undefined) {
      setDraft(entry, { ...entry.draft, ...clampTablePosition(position, entry.draft.width, entry.draft.height) });
      return;
    }
    const table = entry.saved;
    setPlan((current) => movePlanTable(current, table, position, entry.view.width, entry.view.height));
    setPlanIssues([]);
    setStatus(null);
  }
  /** A new size is a panel change; a pending position of the same table is kept inside the grid for it. */
  function resizeTo(entry: Entry, size: { width: number; height: number }): void {
    if (busy) return;
    setDraft(entry, { ...entry.draft, ...size });
    if (!entry.isNew) setPlan((current) => clampPlanMove(current, entry.tableId, size.width, size.height));
  }
  const square = selected?.draft.shape === "square";
  /** A drag or key press ends on whole cells; a pending position equal to the saved one leaves the plan draft. */
  function commitMove(entry: Entry): void {
    if (entry.isNew || entry.saved === undefined) { setDraft(entry, snapped(entry.draft)); return; }
    const table = entry.saved;
    setPlan((current) => commitPlanMove(current, table, entry.view.width, entry.view.height));
  }
  /** A size drag or button ends on whole cells. */
  function commitResize(entry: Entry): void {
    const base = snapped(entry.view);
    setDraft(entry, { ...entry.draft, width: base.width, height: base.height, ...(entry.isNew ? { x: base.x, y: base.y } : {}) });
  }
  function nudgeSize(entry: Entry, deltaCols: number, deltaRows: number): void {
    const base = snapped(entry.view);
    resizeTo(entry, base.shape === "square" ? resizeSquareCells(base, deltaCols, deltaRows) : resizeTableCells(base, deltaCols, deltaRows));
  }
  function nudgeCapacity(entry: Entry, delta: number): void {
    const current = Number.parseInt(entry.draft.capacity, 10);
    const base = Number.isFinite(current) ? current : 4;
    setDraft(entry, { ...entry.draft, capacity: String(Math.max(1, Math.min(50, base + delta))) });
  }
  function changeShape(entry: Entry, shape: string): void {
    if (busy) return;
    const shaped = applyDraftShape(entry.view, shape);
    setDraft(entry, { ...entry.draft, shape: shaped.shape, width: shaped.width, height: shaped.height });
    if (!entry.isNew) setPlan((current) => clampPlanMove(current, entry.tableId, shaped.width, shaped.height));
  }
  function startNew(name: string, capacity: string, shape: string): string | undefined {
    const slot = firstFreeSlot(entries.map((entry) => entry.view));
    if (slot === undefined) return "No hay espacio libre en el plano para una mesa de 4×4.";
    const tableId = crypto.randomUUID();
    setEdit({ tableId, isNew: true, baseVersion: 0, draft: applyDraftShape({ name, capacity, shape: "rectangle", x: slot.x, y: slot.y, width: 4, height: 4 }, shape) });
    setSelectedId(tableId);
    clearFeedback();
    return undefined;
  }
  function cancel(): void {
    if (busy || edit === null) return;
    if (edit.isNew) setSelectedId(null);
    setEdit(null);
    clearFeedback();
  }
  function cancelPlan(): void {
    if (busy) return;
    setPlan({});
    setPlanIssues([]);
  }

  /** This editor's own save moved a table between versions: drafts based on the old one follow it instead of turning into conflicts. */
  function followOwnSave(tableId: string, fromVersion: number, toVersion: number): void {
    setPlan((current) => rebasePlanMove(current, tableId, fromVersion, toVersion));
    setEdit((current) => current !== null && current.tableId === tableId && !current.isNew ? { ...current, baseVersion: rebaseVersion(current.baseVersion, fromVersion, toVersion) } : current);
  }

  function failed(result: Exclude<DiningActionResult, { ok: true }>, key: string): void {
    if (result.error !== "unavailable") attempts.current.delete(key);
    if (result.error === "conflict") {
      if (edit?.isNew) { setProblem("Ya existe una mesa con ese nombre. Elige otro nombre."); return; }
      setEdit(null);
      report({ tableId: selectedId ?? "", kind: "conflict", text: CONFLICT_TEXT });
      router.refresh();
      return;
    }
    setProblem(failureText(result.error));
  }

  function attemptFor(key: string): Attempt {
    const attempt = attempts.current.get(key) ?? newAttempt();
    attempts.current.set(key, attempt);
    return attempt;
  }

  async function save(): Promise<void> {
    if (busy || edit === null || !dirty) return;
    const check = validateTableDetails(edit.draft);
    if (!check.ok) { setProblem(check.message); return; }
    const draft = snapped(edit.draft);
    setProblem(null);
    setSaving(true);
    try {
      if (edit.isNew) {
        const geometry: Geometry = { x: draft.x, y: draft.y, width: draft.width, height: draft.height };
        const geometryKey = `${geometry.x}:${geometry.y}:${geometry.width}:${geometry.height}`;
        // One attempt per draft content: retrying after a network error replays the same table id and attempt.
        const key = `new:${edit.tableId}|${zone.zoneId}|${check.name}|${check.capacity}|${check.shape}|${geometryKey}`;
        let result: DiningActionResult;
        try { result = await createDiningTableAction({ tableId: edit.tableId, zoneId: zone.zoneId, name: check.name, capacity: check.capacity, shape: check.shape, layout: geometry, attempt: attemptFor(key) }); }
        catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
        if (!result.ok) { failed(result, key); return; }
        attempts.current.delete(key);
        applyServerTable(result.table);
        setCreatedIds((current) => new Set(current).add(result.table.tableId));
        setEdit(null);
        report({ tableId: result.table.tableId, kind: "saved", text: "Mesa creada" });
        router.refresh();
        return;
      }
      let current = tablesRef.current[edit.tableId];
      if (current === undefined) return;
      // The draft was made on baseVersion: if the server table moved on, nothing is sent and the server copy wins.
      if (draftIsStale(edit.baseVersion, current.version)) {
        setEdit(null);
        report({ tableId: edit.tableId, kind: "conflict", text: CONFLICT_TEXT });
        router.refresh();
        return;
      }
      let version = edit.baseVersion;
      const pendingChanges = panelChanges(current, draft);
      if (pendingChanges.layout) {
        // Only the size changes here: the position sent is the SAVED one, never a pending plan position.
        const geometry = panelLayout(current.layout, draft);
        const key = `${current.tableId}:${version}:layout:${geometry.x}:${geometry.y}:${geometry.width}:${geometry.height}`;
        let result: DiningActionResult;
        try { result = await saveDiningTableLayoutAction({ tableId: current.tableId, expectedVersion: version, layout: geometry, attempt: attemptFor(key) }); }
        catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
        if (!result.ok) { failed(result, key); return; }
        attempts.current.delete(key);
        applyServerTable(result.table);
        followOwnSave(current.tableId, version, result.table.version);
        current = result.table;
        version = result.table.version;
      }
      if (pendingChanges.details) {
        const key = `${current.tableId}:${version}:details:${check.name}|${check.capacity}|${check.shape}`;
        let result: DiningActionResult;
        try { result = await updateDiningTableDetailsAction({ tableId: current.tableId, expectedVersion: version, name: check.name, capacity: check.capacity, shape: check.shape, attempt: attemptFor(key) }); }
        catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
        if (!result.ok) { failed(result, key); return; }
        attempts.current.delete(key);
        applyServerTable(result.table);
        followOwnSave(current.tableId, version, result.table.version);
      }
      setEdit(null);
      report({ tableId: edit.tableId, kind: "saved", text: "Cambios guardados" });
    } finally { setSaving(false); }
  }

  /** «Guardar plano»: one layout command per moved table, in sequence; failures stay pending with their reason. */
  async function savePlan(): Promise<void> {
    if (busy) return;
    const { commands, conflicts } = planSaveCommands(plan, tablesRef.current);
    if (commands.length === 0 && conflicts.length === 0) return;
    const nameOf = (tableId: string): string => tablesRef.current[tableId]?.name ?? "La mesa";
    const issues: PlanIssue[] = [];
    let remaining = plan;
    let refresh = false;
    setPlanIssues([]);
    setPlanSaving(true);
    try {
      for (const tableId of conflicts) {
        remaining = applyPlanOutcome(remaining, tableId, "conflict");
        issues.push({ tableId, text: `${nameOf(tableId)}: cambió en otro dispositivo; se restauró su posición.` });
        refresh = true;
      }
      for (const command of commands) {
        const key = layoutAttemptKey(command);
        let result: DiningActionResult;
        try { result = await saveDiningTableLayoutAction({ tableId: command.tableId, expectedVersion: command.expectedVersion, layout: command.layout, attempt: attemptFor(key) }); }
        catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
        if (result.ok) {
          attempts.current.delete(key);
          applyServerTable(result.table);
          followOwnSave(command.tableId, command.expectedVersion, result.table.version);
          remaining = applyPlanOutcome(remaining, command.tableId, "saved");
          continue;
        }
        if (result.error !== "unavailable") attempts.current.delete(key);
        if (result.error === "conflict") {
          remaining = applyPlanOutcome(remaining, command.tableId, "conflict");
          issues.push({ tableId: command.tableId, text: `${nameOf(command.tableId)}: cambió en otro dispositivo; se restauró su posición.` });
          refresh = true;
          continue;
        }
        issues.push({ tableId: command.tableId, text: `${nameOf(command.tableId)}: ${failureText(result.error)}` });
        // Without a session or a connection the rest would fail the same way; they stay pending untouched.
        if (result.error === "denied" || result.error === "unavailable") break;
      }
      setPlan((current) => Object.keys(current).reduce((next, tableId) => remaining[tableId] === undefined ? withoutMove(next, tableId) : next, current));
      setPlanIssues(issues);
      if (issues.length === 0) report({ tableId: "", kind: "saved", text: "Plano guardado" });
      if (refresh) router.refresh();
    } finally { setPlanSaving(false); }
  }

  const zoomFactor = zoom / 100;
  function resetView(): void {
    setZoom(100);
    setPan({ x: 0, y: 0 });
    if (viewport.current !== null) { viewport.current.scrollLeft = 0; viewport.current.scrollTop = 0; }
  }
  function onPanDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.target !== event.currentTarget || (event.pointerType === "mouse" && event.button !== 0)) return;
    panDrag.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, start: pan };
    setPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function clampedPan(offset: TablePosition): TablePosition {
    const view = viewport.current;
    const content = canvas.current;
    if (view === null || content === null) return offset;
    return clampPan(offset, { width: view.clientWidth, height: view.clientHeight }, { width: content.offsetWidth * zoomFactor, height: content.offsetHeight * zoomFactor });
  }
  function onPanMove(event: PointerEvent<HTMLDivElement>): void {
    const current = panDrag.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    setPan(clampedPan({ x: current.start.x + (event.clientX - current.clientX) / zoomFactor, y: current.start.y + (event.clientY - current.clientY) / zoomFactor }));
  }
  function onPanEnd(event: PointerEvent<HTMLDivElement>): void {
    if (panDrag.current?.pointerId !== event.pointerId) return;
    panDrag.current = null;
    setPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  /** Focus can scroll an overflow-hidden box; fold that scroll back into the pan so the table stays in view. */
  function onViewportScroll(event: UIEvent<HTMLDivElement>): void {
    const element = event.currentTarget;
    if (element.scrollLeft === 0 && element.scrollTop === 0) return;
    const offset = { x: pan.x - element.scrollLeft, y: pan.y - element.scrollTop };
    element.scrollLeft = 0;
    element.scrollTop = 0;
    setPan(clampedPan(offset));
  }

  const limits = selected === undefined ? undefined : (() => {
    const base = snapped(selected.view);
    const bigger = resizeSquareCells(base, 1, 1).width !== base.width;
    const smaller = resizeSquareCells(base, -1, -1).width !== base.width;
    return {
      bigger, smaller,
      wider: resizeTableCells(base, 1, 0).width !== base.width, narrower: resizeTableCells(base, -1, 0).width !== base.width,
      taller: resizeTableCells(base, 0, 1).height !== base.height, shorter: resizeTableCells(base, 0, -1).height !== base.height,
    };
  })();
  const selectedStatus = status !== null && status.tableId === selectedId ? status : undefined;

  return (
    <div className="min-w-0">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-5">
        <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="break-words font-heading text-lg font-bold text-text sm:text-xl">{zone.name} <span className="font-semibold text-text-muted">· {entries.length} mesas</span></h2>
              {canManage && <CreateTableDialog tableCount={entries.length} canStart={canStartNew} onAdd={startNew} />}
            </div>
            <PlanZoomControls zoom={zoom} onZoomChange={setZoom} onFit={resetView} />
          </div>
          <div className="px-3 pb-3 pt-3 sm:px-5 sm:pb-4">
            {planIssues.length > 0 && <ul role="alert" className="mb-2 grid gap-1 rounded-xl bg-error-bg p-2 text-sm text-error">{planIssues.map((issue) => <li key={issue.tableId}>{issue.text}</li>)}</ul>}
            {status?.tableId === "" && <p role="status" aria-live="polite" className="mb-2 text-sm text-text-muted">{status.text}</p>}
            <div ref={viewport} onScroll={onViewportScroll} className="relative h-[420px] overflow-hidden rounded-xl bg-[oklch(96.5%_0.006_240)] lg:h-[540px]" role="group" aria-label={`Plano de ${zone.name}`}>
              <div ref={canvas} onPointerDown={onPanDown} onPointerMove={onPanMove} onPointerUp={onPanEnd} onPointerCancel={onPanEnd}
                style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoomFactor})`, transformOrigin: "top left" }}
                className={`grid h-[2100px] w-full min-w-[520px] touch-none select-none grid-cols-[repeat(24,minmax(20px,1fr))] grid-rows-[repeat(100,20px)] gap-px bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-[size:calc(100%/24)_21px] p-2 ${panning ? "cursor-grabbing" : "cursor-grab"}`}>
                {entries.map((entry) => <TableCard key={entry.tableId} entry={entry} status={status?.tableId === entry.tableId ? status : undefined} selected={selectedId === entry.tableId} canManage={canManage} canvas={canvas} zoom={zoom}
                  onSelect={() => select(entry.tableId)} onMove={(position) => move(entry, position)} onResize={(size) => resizeTo(entry, size)}
                  onCommitMove={() => commitMove(entry)} onCommitResize={() => commitResize(entry)} />)}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3 text-xs text-text-muted">
              <MouseIcon />
              <span>Arrastra para mover · Usa las flechas para ajustar</span>
              {canManage && <span className="hidden sm:inline">· Mayús: 4 celdas · Arrastra el fondo para desplazar</span>}
            </div>
          </div>
        </section>
        <aside className="mt-4 rounded-2xl border border-border bg-surface p-4 shadow-sm lg:sticky lg:top-4 lg:mt-0" aria-label="Mesa seleccionada">
          <div className="flex items-center gap-2 border-b border-border pb-3 text-text">
            <SlidersIcon />
            <h2 className="font-heading text-base font-bold text-text">Propiedades de mesa</h2>
          </div>
          {selected === undefined || limits === undefined ? (
            <p className="px-2 py-8 text-center text-sm text-text-muted">Selecciona una mesa del plano para ver sus detalles.</p>
          ) : (
            <div className="w-full min-w-0 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="break-words font-heading text-lg font-bold leading-tight text-text">{selected.draft.name}</h3>
                {dirty && <span className="inline-flex items-center gap-1 rounded-full bg-[oklch(94%_0.05_85)] px-2.5 py-1 text-[11px] font-semibold text-[oklch(42%_0.11_70)]"><AlertCircleIcon size={12} />{selected.isNew ? "Mesa nueva sin guardar" : "Cambios sin guardar"}</span>}
                {selected.pending && <span className="inline-flex items-center gap-1 rounded-full bg-[oklch(94%_0.05_85)] px-2.5 py-1 text-[11px] font-semibold text-[oklch(42%_0.11_70)]"><AlertCircleIcon size={12} />Posición pendiente</span>}
              </div>
              <p role="status" aria-live="polite" className={`mt-1.5 min-h-5 text-xs ${selectedStatus?.kind === "conflict" || selectedStatus?.kind === "error" ? "font-semibold text-error" : "text-text-muted"}`}>{selectedStatus?.text ?? ""}</p>
              {blocked !== null && <p role="alert" className="mt-1 rounded-xl bg-error-bg p-2 text-xs text-error">{blocked}</p>}
              {canManage && <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="grid gap-4" aria-label="Datos de la mesa">
                <Field className="text-xs font-semibold text-text" hint="Cómo se llama la mesa en el plano y al tomar pedidos, por ejemplo Mesa 4 o Terraza 2. Debe ser única en la sucursal." label="Nombre">{(id) => <input id={id} name="name" type="text" required maxLength={40} value={selected.draft.name} onChange={(event) => setDraft(selected, { ...selected.draft, name: event.target.value })} className={input} />}</Field>
                <Field className="text-xs font-semibold text-text" hint="Cuántas personas caben; se usa para sugerir mesa, no limita la cuenta." label="Capacidad">{(id) => <div className="mt-1.5 flex items-center gap-3">
                  <div className="inline-flex items-stretch overflow-hidden rounded-xl border border-border bg-surface">
                    <button type="button" aria-label="Reducir capacidad" className="inline-flex h-11 w-10 items-center justify-center text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45" disabled={busy || Number.parseInt(selected.draft.capacity, 10) <= 1} onClick={() => nudgeCapacity(selected, -1)}><PlusMinusIcon plus={false} /></button>
                    <input id={id} name="capacity" type="text" inputMode="numeric" required value={selected.draft.capacity} onChange={(event) => setDraft(selected, { ...selected.draft, capacity: event.target.value })} className="h-11 w-12 border-x border-border bg-surface text-center text-sm font-semibold tabular-nums text-text focus-visible:outline-2 focus-visible:outline-accent" />
                    <button type="button" aria-label="Aumentar capacidad" className="inline-flex h-11 w-10 items-center justify-center text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45" disabled={busy || Number.parseInt(selected.draft.capacity, 10) >= 50} onClick={() => nudgeCapacity(selected, 1)}><PlusMinusIcon plus /></button>
                  </div>
                  <span className="text-sm text-text-muted">personas</span>
                </div>}</Field>
                <div>
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-text"><span>Forma</span><FieldHint label="Forma" text="Cómo se dibuja la mesa en el plano. Es sólo visual; no cambia la capacidad. Cuadrada iguala el largo al ancho." /></span>
                  <div className="mt-1.5 grid grid-cols-3 gap-2" role="group" aria-label="Forma">
                    {shapeOptions.map((option) => {
                      const active = selected.draft.shape === option.value;
                      return <button key={option.value} type="button" aria-pressed={active} className={active ? shapeSelected : shapeIdle} disabled={busy} onClick={() => changeShape(selected, option.value)}>
                        {active && <span aria-hidden="true" className="absolute right-1.5 top-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[oklch(38%_0.08_205)] text-white"><CheckBadgeIcon /></span>}
                        <ShapePreview shape={option.value} />
                        <span>{option.label}</span>
                      </button>;
                    })}
                  </div>
                </div>
                <div>
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-text"><span>Tamaño</span><FieldHint label="Tamaño de la mesa" text="Ancho y largo de la mesa en el plano, en celdas. Usa los botones para hacerla más grande o más chica; no cambia la capacidad." /></span>
                  <div className="mt-1.5 grid gap-2" role="group" aria-label="Tamaño de la mesa">
                    {square ? (
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" className={button} disabled={busy || !limits.smaller} onClick={() => nudgeSize(selected, -1, -1)}><PlusMinusIcon plus={false} />Más chica</button>
                        <button type="button" className={button} disabled={busy || !limits.bigger} onClick={() => nudgeSize(selected, 1, 1)}><PlusMinusIcon plus />Más grande</button>
                      </div>
                    ) : <>
                    <div role="group" aria-label="Ancho"><p className="text-[11px] font-medium text-text-muted">Ancho</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <button type="button" className={button} disabled={busy || !limits.narrower} onClick={() => nudgeSize(selected, -1, 0)}><PlusMinusIcon plus={false} />Más angosta</button>
                        <button type="button" className={button} disabled={busy || !limits.wider} onClick={() => nudgeSize(selected, 1, 0)}><PlusMinusIcon plus />Más ancha</button>
                      </div></div>
                    <div role="group" aria-label="Largo"><p className="text-[11px] font-medium text-text-muted">Largo</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <button type="button" className={button} disabled={busy || !limits.shorter} onClick={() => nudgeSize(selected, 0, -1)}><PlusMinusIcon plus={false} />Más corta</button>
                        <button type="button" className={button} disabled={busy || !limits.taller} onClick={() => nudgeSize(selected, 0, 1)}><PlusMinusIcon plus />Más larga</button>
                      </div></div>
                    </>}
                  </div>
                </div>
                {problem !== null && <p role="alert" className="rounded-xl bg-error-bg p-2 text-sm text-error">{problem}</p>}
                {dirty && <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                  <button type="submit" className={`${primary} flex-1`} disabled={busy || !dirty}>{saving ? "Guardando…" : "Guardar cambios"}</button>
                  <button type="button" className={`${button} flex-1`} disabled={busy || !dirty} onClick={cancel}>Cancelar</button>
                </div>}
              </form>}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function TableCard({ entry, status, selected, canManage, canvas, zoom, onSelect, onMove, onResize, onCommitMove, onCommitResize }: {
  readonly entry: Entry; readonly status: Status | undefined; readonly selected: boolean; readonly canManage: boolean;
  readonly canvas: RefObject<HTMLDivElement | null>; readonly zoom: number; readonly onSelect: () => boolean; readonly onMove: (position: TablePosition) => void;
  readonly onResize: (size: { width: number; height: number }) => void; readonly onCommitMove: () => void; readonly onCommitResize: () => void;
}): ReactNode {
  const [step, setStep] = useState({ x: 21, y: 21 });
  const drag = useRef<{ pointerId: number; clientX: number; clientY: number; start: TablePosition; step: { x: number; y: number }; moved: boolean } | null>(null);
  const resize = useRef<{ pointerId: number; clientX: number; clientY: number; start: Geometry; step: { x: number; y: number } } | null>(null);
  const draft = entry.view;
  const { width, height } = draft;
  const position = { x: draft.x, y: draft.y };
  const round = draft.shape === "round";
  const zoomFactor = zoom / 100;

  function onPointerDown(event: PointerEvent<HTMLElement>): void {
    if (event.button !== 0) return;
    if (!onSelect()) return;
    if (!canManage || canvas.current === null) return;
    event.preventDefault();
    const measured = cellStep(canvas.current);
    setStep(measured);
    drag.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, start: position, step: measured, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent<HTMLElement>): void {
    const current = drag.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.clientX;
    const dy = event.clientY - current.clientY;
    if (!current.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    current.moved = true;
    onMove({ x: current.start.x + dx / (current.step.x * zoomFactor), y: current.start.y + dy / (current.step.y * zoomFactor) });
  }
  function endDrag(event: PointerEvent<HTMLElement>, save: boolean): void {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (save && current.moved) onCommitMove();
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(); return; }
    if (!canManage || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    if (!onSelect()) return;
    onMove(moveTableByKeyboard(position, event.key, event.shiftKey, width, height));
  }

  function onHandleDown(event: PointerEvent<HTMLElement>): void {
    if (event.button !== 0 || canvas.current === null) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect();
    const base = { ...savedTablePosition(position, width, height), width, height };
    resize.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, start: base, step: cellStep(canvas.current) };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onHandleMove(event: PointerEvent<HTMLElement>): void {
    const current = resize.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const deltaCols = (event.clientX - current.clientX) / (current.step.x * zoomFactor);
    const deltaRows = (event.clientY - current.clientY) / (current.step.y * zoomFactor);
    onResize(draft.shape === "square" ? resizeSquareCells(current.start, deltaCols, deltaRows) : resizeTableCells(current.start, deltaCols, deltaRows));
  }
  function endResize(event: PointerEvent<HTMLElement>, save: boolean): void {
    const current = resize.current;
    if (current?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    resize.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (save) onCommitResize();
  }
  function stop(event: MouseEvent<HTMLElement>): void { event.stopPropagation(); }

  return (
    <article role="button" tabIndex={0} aria-pressed={selected} aria-label={`Mesa ${draft.name}, ${draft.capacity} personas. Enter para seleccionar.${canManage ? " Flechas para mover." : ""}`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(event) => endDrag(event, true)} onPointerCancel={(event) => endDrag(event, false)} onKeyDown={onKeyDown}
      style={{ gridColumn: `${Math.floor(position.x) + 1} / span ${width}`, gridRow: `${Math.floor(position.y) + 1} / span ${height}`, transform: `translate(${(position.x % 1) * step.x}px, ${(position.y % 1) * step.y}px)`, ...(selected ? { boxShadow: "0 0 0 3px oklch(82% 0.05 205)" } : {}) }}
      className={`${selected ? editorTableSelected : editorTableIdle} ${canManage ? "cursor-grab touch-none active:cursor-grabbing" : "cursor-pointer"} ${tableShapeClass(draft.shape)}`}>
      {entry.pending && <span className="pointer-events-none absolute left-1 top-1 rounded-full bg-[oklch(93%_0.06_85)] px-1.5 py-0.5 text-[8px] font-semibold leading-none text-[oklch(42%_0.11_70)]">Movida</span>}
      <strong className="line-clamp-2 w-full break-words text-[9px] font-bold leading-[1.1] sm:text-[11px]">{draft.name}</strong>
      <span className="text-[10px] leading-tight text-text-muted">{draft.capacity} pers.</span>
      {entry.isNew ? <span className="w-full truncate text-[9px] leading-tight text-text-muted">Sin guardar</span>
        : status !== undefined && <span className={`w-full truncate text-[9px] leading-tight ${status.kind === "conflict" || status.kind === "error" ? "font-semibold text-error" : "text-text-muted"}`}>{status.kind === "conflict" || status.kind === "error" ? "Sin guardar" : status.text}</span>}
      {canManage && selected && <span aria-hidden="true" onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={(event) => endResize(event, true)} onPointerCancel={(event) => endResize(event, false)} onClick={stop}
        className={`absolute h-7 w-7 cursor-nwse-resize touch-none after:absolute after:bottom-1 after:right-1 after:h-3 after:w-3 after:rounded-[2px] after:border-2 after:border-[oklch(35%_0.08_205)] after:bg-surface ${round ? "bottom-[10%] right-[10%]" : "bottom-0 right-0"}`} />}
    </article>
  );
}

function CreateTableDialog({ tableCount, canStart, onAdd }: {
  readonly tableCount: number; readonly canStart: () => boolean; readonly onAdd: (name: string, capacity: string, shape: string) => string | undefined;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("4");
  const [shape, setShape] = useState("round");
  const [problem, setProblem] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  function show(): void {
    if (!canStart()) return;
    setName(`Mesa ${tableCount + 1}`); setCapacity("4"); setShape("round"); setProblem(null); setOpen(true);
  }
  function close(): void {
    setOpen(false);
    opener.current?.focus();
  }
  useEffect(() => { if (open) nameField.current?.focus(); }, [open]);

  function keys(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape") { event.stopPropagation(); close(); return; }
    if (event.key !== "Tab" || dialog.current === null) return;
    const controls = Array.from(dialog.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled])"));
    const first = controls[0]; const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const check = validateTableDetails({ name, capacity, shape });
    if (!check.ok) { setProblem(check.message); return; }
    const refused = onAdd(check.name, String(check.capacity), check.shape);
    if (refused !== undefined) { setProblem(refused); return; }
    setOpen(false);
  }

  return <>
    <button ref={opener} type="button" className={outlinePrimary} aria-haspopup="dialog" onClick={show}><PlusIcon />Nueva mesa</button>
    {open && typeof document !== "undefined" && createPortal(
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-2 sm:p-4" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
        <div ref={dialog} role="dialog" aria-modal="true" aria-label="Nueva mesa" onKeyDown={keys} className="flex max-h-full w-full max-w-sm flex-col rounded-xl border border-border bg-surface shadow-xl">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border p-4">
            <h2 className="font-heading text-base font-semibold text-text">Nueva mesa</h2>
            <button type="button" className={button} aria-label="Cerrar" onClick={close}>✕</button>
          </div>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-4">
              <Field className="text-xs font-medium" hint="Cómo se llama la mesa en el plano y al tomar pedidos, por ejemplo Mesa 4 o Terraza 2. Debe ser única en la sucursal." label="Nombre">{(id) => <input id={id} ref={nameField} name="name" type="text" required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} className={input} />}</Field>
              <Field className="text-xs font-medium" hint="Cuántas personas caben; se usa para sugerir mesa, no limita la cuenta." label="Capacidad (personas)">{(id) => <input id={id} name="capacity" type="text" inputMode="numeric" required value={capacity} onChange={(event) => setCapacity(event.target.value)} className={`${input} max-w-[8rem]`} />}</Field>
              <Field className="text-xs font-medium" hint="Cómo se dibuja la mesa en el plano. Es sólo visual; no cambia la capacidad." label="Forma">{(id) => <select id={id} name="shape" value={shape} onChange={(event) => setShape(event.target.value)} className={`${input} max-w-[12rem]`}>
                <option value="round">Redonda</option><option value="square">Cuadrada</option><option value="rectangle">Rectangular</option></select>}</Field>
              <p className="text-xs text-text-muted">La mesa se agrega al plano como borrador en el primer espacio libre; muévela, ajusta su tamaño y pulsa Guardar cambios para crearla.</p>
              {problem !== null && <p role="alert" className="rounded-lg bg-error-bg p-2 text-[13px] text-error">{problem}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border p-4">
              <button type="button" className={button} onClick={close}>Cancelar</button>
              <button type="submit" className={primary}>Agregar al plano</button>
            </div>
          </form>
        </div>
      </div>, document.body)}
  </>;
}
