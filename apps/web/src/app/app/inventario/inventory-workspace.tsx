"use client";

import type { BranchScope, InventoryItemV1, InventoryWarehouseV1 } from "@super-restaurant/shared-types";
import { INVENTORY_UNITS } from "@super-restaurant/shared-types";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { Field, FieldHint } from "../../../components/field-hint";
import {
  INVENTORY_TABS,
  INVENTORY_TAB_LABELS,
  filterInventoryItems,
  formatInventoryNumber,
  inventoryTabHref,
  inventoryUnitLabel,
  parseInventoryTab,
  parseInventoryWholeNumber,
  warehouseDefaultLabel,
  type InventoryTab,
} from "../../../lib/inventory-ui";
import { uiButton } from "../../../lib/ui-classes";
import { AlertsPanel } from "./alerts-panel";
import { InventoryModal } from "./inventory-modal";
import {
  Badge,
  MobileLabel,
  TablePagination,
  tableBodyClass,
  tableClass,
  tableContainerClass,
  tableHeadClass,
  tdClass,
  thClass,
  trClass,
  useClientPagination,
} from "./inventory-table";
import { MovementsPanel } from "./movements-panel";
import { PurchasingPanel } from "./purchasing-panel";
import { RecipesPanel } from "./recipes-panel";
import { useInventoryDevice } from "./use-inventory-device";
import type { InventoryActionResult, InventoryError, InventoryOperation } from "./actions";

const panelClass = "flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4";
const inputClass = "min-h-11 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent";
const numericInputClass = `${inputClass} max-w-[10rem]`;
const checkboxClass = "h-5 w-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const tabBaseClass = "inline-flex h-11 min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const tabSelectedClass = "border-accent text-accent";
const tabIdleClass = "border-transparent text-text-muted hover:text-text";
const countClass = "rounded-full bg-bg px-1.5 text-[11px] font-semibold tabular-nums text-text-muted";
const compactBase = "relative inline-flex h-8 min-h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70";
const compactSecondary = `${compactBase} border-border bg-surface text-text hover:bg-bg`;
const fieldsetClass = "grid min-w-0 gap-3 rounded-lg border border-border p-3";
const legendClass = "px-1 text-xs font-semibold text-text-muted";

const LIST_ERRORS: Readonly<Record<InventoryError, string>> = {
  conflict: "El inventario cambió en otro dispositivo. Actualiza la lista.",
  denied: "Tu sesión o rol ya no permite consultar el inventario.",
  invalid: "No se pudo leer la solicitud. Actualiza la página e inténtalo de nuevo.",
  missing: "El registro ya no existe. Actualiza la lista.",
  timeout: "El servidor tardó demasiado. Reintenta.",
  unauthenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  unavailable: "No se pudo conectar con el inventario. Revisa la conexión e inténtalo de nuevo.",
};

const SAVE_ERRORS: Readonly<Record<InventoryError, string>> = {
  conflict: "La clave interna ya está en uso o el registro cambió en otro dispositivo. Revisa los datos.",
  denied: "Tu rol ya no permite modificar el inventario.",
  invalid: "Revisa los datos del formulario e inténtalo de nuevo.",
  missing: "El registro ya no existe. Cierra el diálogo y actualiza la lista.",
  timeout: "El servidor tardó demasiado. Reintenta.",
  unauthenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  unavailable: "No se pudo guardar. Revisa la conexión e inténtalo de nuevo.",
};

type LoadState<T> =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: InventoryError }
  | { readonly status: "ready"; readonly value: T };

type DialogState =
  | { readonly kind: "item"; readonly item?: InventoryItemV1 }
  | { readonly kind: "warehouse"; readonly warehouse?: InventoryWarehouseV1 };

interface InventoryWorkspaceProps {
  readonly action: (operation: InventoryOperation, input?: unknown) => Promise<InventoryActionResult>;
  readonly actorId: string;
  readonly canManage: boolean;
  readonly canRead: boolean;
  readonly initialTab: InventoryTab;
  readonly scope: BranchScope;
}

export function InventoryWorkspace({ action, actorId, canManage, canRead, initialTab, scope }: InventoryWorkspaceProps): ReactNode {
  const device = useInventoryDevice(actorId, scope);
  const [activeTab, setActiveTab] = useState<InventoryTab>(initialTab);
  const [items, setItems] = useState<LoadState<readonly InventoryItemV1[]>>({ status: "idle" });
  const [warehouses, setWarehouses] = useState<LoadState<readonly InventoryWarehouseV1[]>>({ status: "idle" });
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<DialogState>();
  const [notice, setNotice] = useState<string>();
  const tabRefs = useRef<Partial<Record<InventoryTab, HTMLButtonElement | null>>>({});
  const insumosTabId = useId();
  const recetasTabId = useId();
  const almacenesTabId = useId();
  const movimientosTabId = useId();
  const comprasTabId = useId();
  const alertasTabId = useId();
  const insumosPanelId = useId();
  const recetasPanelId = useId();
  const almacenesPanelId = useId();
  const movimientosPanelId = useId();
  const comprasPanelId = useId();
  const alertasPanelId = useId();
  const tabButtonIds: Readonly<Record<InventoryTab, string>> = {
    alertas: alertasTabId,
    almacenes: almacenesTabId,
    compras: comprasTabId,
    insumos: insumosTabId,
    movimientos: movimientosTabId,
    recetas: recetasTabId,
  };
  const tabPanelIds: Readonly<Record<InventoryTab, string>> = {
    alertas: alertasPanelId,
    almacenes: almacenesPanelId,
    compras: comprasPanelId,
    insumos: insumosPanelId,
    movimientos: movimientosPanelId,
    recetas: recetasPanelId,
  };

  async function loadItems(): Promise<void> {
    setItems({ status: "loading" });
    try {
      const reply = await action("listItems");
      if (reply.ok && "items" in reply) {
        setItems({ status: "ready", value: reply.items });
        return;
      }
      setItems({ error: reply.ok ? "unavailable" : reply.error, status: "error" });
    } catch {
      setItems({ error: "unavailable", status: "error" });
    }
  }

  async function loadWarehouses(): Promise<void> {
    setWarehouses({ status: "loading" });
    try {
      const reply = await action("listWarehouses");
      if (reply.ok && "warehouses" in reply) {
        setWarehouses({ status: "ready", value: reply.warehouses });
        return;
      }
      setWarehouses({ error: reply.ok ? "unavailable" : reply.error, status: "error" });
    } catch {
      setWarehouses({ error: "unavailable", status: "error" });
    }
  }

  useEffect(() => {
    const urlTab = parseInventoryTab(new URL(window.location.href).searchParams.get("tab"));
    if (urlTab !== undefined && urlTab !== initialTab) setActiveTab(urlTab);
    if (urlTab === undefined) {
      window.history.replaceState(null, "", inventoryTabHref(initialTab, window.location.search));
    }
    const onPopState = (): void => {
      const nextTab = parseInventoryTab(new URL(window.location.href).searchParams.get("tab"));
      if (nextTab !== undefined) setActiveTab(nextTab);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [initialTab]);

  useEffect(() => {
    if ((activeTab === "insumos" || activeTab === "movimientos" || activeTab === "recetas"
      || activeTab === "compras" || activeTab === "alertas") && items.status === "idle") void loadItems();
  }, [activeTab, items.status]);

  useEffect(() => {
    if ((activeTab === "almacenes" || activeTab === "movimientos" || activeTab === "compras"
      || activeTab === "alertas") && warehouses.status === "idle") {
      void loadWarehouses();
    }
  }, [activeTab, warehouses.status]);

  useEffect(() => {
    if (notice === undefined) return undefined;
    const timeout = window.setTimeout(() => setNotice(undefined), 4_000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  function selectTab(tab: InventoryTab): void {
    setActiveTab(tab);
    window.history.replaceState(null, "", inventoryTabHref(tab, window.location.search));
  }

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, currentTab: InventoryTab): void {
    const currentIndex = INVENTORY_TABS.indexOf(currentTab);
    if (currentIndex === -1) return;
    let targetIndex = -1;
    if (event.key === "ArrowRight") targetIndex = (currentIndex + 1) % INVENTORY_TABS.length;
    else if (event.key === "ArrowLeft") targetIndex = (currentIndex - 1 + INVENTORY_TABS.length) % INVENTORY_TABS.length;
    else if (event.key === "Home") targetIndex = 0;
    else if (event.key === "End") targetIndex = INVENTORY_TABS.length - 1;
    if (targetIndex === -1) return;
    event.preventDefault();
    const nextTab = INVENTORY_TABS[targetIndex];
    if (nextTab === undefined) return;
    selectTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  function itemSaved(saved: InventoryItemV1): void {
    setItems((current) => {
      if (current.status !== "ready") return { status: "ready", value: [saved] };
      const exists = current.value.some((item) => item.id === saved.id);
      return {
        status: "ready",
        value: exists ? current.value.map((item) => item.id === saved.id ? saved : item) : [...current.value, saved],
      };
    });
    setDialog(undefined);
    setNotice("Insumo guardado.");
  }

  function warehouseSaved(): void {
    setDialog(undefined);
    setNotice("Almacén guardado.");
    void loadWarehouses();
  }

  const filteredItems = items.status === "ready" ? filterInventoryItems(items.value, query) : [];
  const itemsPage = useClientPagination(filteredItems);
  const warehousesPage = useClientPagination(
    warehouses.status === "ready" ? warehouses.value : undefined,
  );
  const resetItemsPage = itemsPage.setPage;
  useEffect(() => {
    resetItemsPage(1);
  }, [query, resetItemsPage]);
  const tabCounts: Partial<Record<InventoryTab, number>> = {
    ...(warehouses.status === "ready" ? { almacenes: warehouses.value.length } : {}),
    ...(items.status === "ready" ? { insumos: items.value.length } : {}),
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div role="tablist" aria-label="Secciones de inventario" className="flex min-w-0 flex-wrap gap-1 border-b border-border">
        {INVENTORY_TABS.map((tab) => {
          const selected = activeTab === tab;
          const count = tabCounts[tab];
          return (
            <button
              key={tab}
              ref={(element) => { tabRefs.current[tab] = element; }}
              type="button"
              role="tab"
              id={tabButtonIds[tab]}
              aria-label={INVENTORY_TAB_LABELS[tab]}
              aria-selected={selected}
              aria-controls={tabPanelIds[tab]}
              tabIndex={selected ? 0 : -1}
              className={`${tabBaseClass} ${selected ? tabSelectedClass : tabIdleClass}`}
              onClick={() => selectTab(tab)}
              onKeyDown={(event) => onTabKeyDown(event, tab)}
            >
              {INVENTORY_TAB_LABELS[tab]}
              {count !== undefined && <span aria-hidden="true" className={countClass}>{count}</span>}
            </button>
          );
        })}
      </div>

      {notice !== undefined && (
        <p role="status" className="rounded-lg border border-success bg-success-bg px-3 py-2 text-sm">{notice}</p>
      )}

      {activeTab === "insumos" && (
        <section role="tabpanel" id={insumosPanelId} aria-labelledby={insumosTabId} tabIndex={0} className={panelClass}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1 sm:max-w-sm">
              <Field
                className="grid gap-1 text-sm"
                hint="Escribe parte del nombre o de la clave interna para filtrar la lista."
                label="Buscar insumo"
              >
                {(id) => (
                  <input
                    id={id}
                    type="search"
                    className={inputClass}
                    placeholder="Nombre o clave interna"
                    autoComplete="off"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                )}
              </Field>
            </div>
            {canManage && (
              <button type="button" className={uiButton("primary", "w-full sm:w-auto")}
                onClick={() => setDialog({ kind: "item" })}>
                Nuevo insumo
              </button>
            )}
          </div>

          {items.status === "loading" && <p role="status" className="text-[13px] text-text-muted">Cargando insumos…</p>}
          {items.status === "error" && (
            <LoadError message={LIST_ERRORS[items.error]} onRetry={() => void loadItems()} />
          )}
          {items.status === "ready" && items.value.length === 0 && (
            <p role="status" className="text-[13px] text-text-muted">
              Aún no hay insumos registrados en esta sucursal.{canManage ? " Crea el primero." : ""}
            </p>
          )}
          {items.status === "ready" && items.value.length > 0 && filteredItems.length === 0 && (
            <p role="status" className="text-[13px] text-text-muted">No hay insumos que coincidan con «{query.trim()}».</p>
          )}
          {items.status === "ready" && filteredItems.length > 0 && (
            <>
              <div className={tableContainerClass}>
                <table className={tableClass}>
                  <caption className="sr-only">Insumos de la sucursal</caption>
                  <thead className={tableHeadClass}>
                    <tr>
                      <th scope="col" className={thClass}>Insumo</th>
                      <th scope="col" className={thClass}>Clave interna</th>
                      <th scope="col" className={thClass}>Unidad</th>
                      <th scope="col" className={`${thClass} text-right`}>Factor de compra</th>
                      <th scope="col" className={`${thClass} text-right`}>Mínimo</th>
                      <th scope="col" className={thClass}>Estado</th>
                      {canManage && <th scope="col" className={`${thClass} text-right`}>Acción</th>}
                    </tr>
                  </thead>
                  <tbody className={tableBodyClass}>
                    {itemsPage.items.map((item) => {
                      const unit = inventoryUnitLabel(item.unitCode);
                      return (
                        <tr key={item.id} className={trClass}>
                          <td className={tdClass}>
                            <MobileLabel>Insumo</MobileLabel>
                            <strong className="min-w-0 break-words text-text">{item.name}</strong>
                          </td>
                          <td className={tdClass}>
                            <MobileLabel>Clave interna</MobileLabel>
                            <span className={item.sku === null ? "break-words text-text-muted" : "break-words text-text"}>
                              {item.sku ?? "Sin clave"}
                            </span>
                          </td>
                          <td className={tdClass}>
                            <MobileLabel>Unidad</MobileLabel>
                            <span className="text-text">{unit}</span>
                          </td>
                          <td className={`${tdClass} sm:justify-end`}>
                            <MobileLabel>Factor de compra</MobileLabel>
                            <span className="whitespace-nowrap tabular-nums text-text">
                              {formatInventoryNumber(item.purchaseUnitFactor)}
                            </span>
                          </td>
                          <td className={`${tdClass} sm:justify-end`}>
                            <MobileLabel>Mínimo</MobileLabel>
                            <span className="whitespace-nowrap tabular-nums text-text">
                              {formatInventoryNumber(item.minQuantity)} {unit}
                            </span>
                          </td>
                          <td className={tdClass}>
                            <MobileLabel>Estado</MobileLabel>
                            <Badge tone={item.active ? "success" : "neutral"}>{item.active ? "Activo" : "Inactivo"}</Badge>
                          </td>
                          {canManage && (
                            <td className={`${tdClass} sm:justify-end`}>
                              <MobileLabel>Acción</MobileLabel>
                              <button type="button" className={compactSecondary}
                                onClick={() => setDialog({ item, kind: "item" })}>
                                Editar
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <TablePagination
                page={itemsPage.page}
                pageSize={itemsPage.pageSize}
                total={itemsPage.total}
                totalPages={itemsPage.totalPages}
                onChangePage={itemsPage.setPage}
                onChangePageSize={itemsPage.changePageSize}
              />
            </>
          )}
        </section>
      )}

      {activeTab === "recetas" && (
        <section role="tabpanel" id={recetasPanelId} aria-labelledby={recetasTabId} tabIndex={0} className={panelClass}>
          <RecipesPanel
            action={action}
            canManage={canManage}
            items={items.status === "ready" ? items.value : []}
            itemsStatus={items.status}
            onRetryCatalog={() => { void loadItems(); }}
          />
        </section>
      )}

      {activeTab === "almacenes" && (
        <section role="tabpanel" id={almacenesPanelId} aria-labelledby={almacenesTabId} tabIndex={0} className={panelClass}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-lg font-semibold">Almacenes de la sucursal</h2>
            {canManage && (
              <button type="button" className={uiButton("primary", "w-full sm:w-auto")}
                onClick={() => setDialog({ kind: "warehouse" })}>
                Nuevo almacén
              </button>
            )}
          </div>

          {warehouses.status === "loading" && <p role="status" className="text-[13px] text-text-muted">Cargando almacenes…</p>}
          {warehouses.status === "error" && (
            <LoadError message={LIST_ERRORS[warehouses.error]} onRetry={() => void loadWarehouses()} />
          )}
          {warehouses.status === "ready" && warehouses.value.length === 0 && (
            <p role="status" className="text-[13px] text-text-muted">
              Aún no hay almacenes registrados en esta sucursal.{canManage ? " Crea el primero." : ""}
            </p>
          )}
          {warehouses.status === "ready" && warehouses.value.length > 0 && (
            <>
              <div className={tableContainerClass}>
                <table className={tableClass}>
                  <caption className="sr-only">Almacenes de la sucursal</caption>
                  <thead className={tableHeadClass}>
                    <tr>
                      <th scope="col" className={thClass}>Almacén</th>
                      <th scope="col" className={thClass}>Estado</th>
                      {canManage && <th scope="col" className={`${thClass} text-right`}>Acción</th>}
                    </tr>
                  </thead>
                  <tbody className={tableBodyClass}>
                    {warehousesPage.items.map((warehouse) => {
                      const defaultLabel = warehouseDefaultLabel(warehouse.isDefault);
                      return (
                        <tr key={warehouse.id} className={trClass}>
                          <td className={tdClass}>
                            <MobileLabel>Almacén</MobileLabel>
                            <strong className="min-w-0 break-words text-text">{warehouse.name}</strong>
                          </td>
                          <td className={tdClass}>
                            <MobileLabel>Estado</MobileLabel>
                            <span className="flex flex-wrap items-center gap-1.5">
                              {defaultLabel !== null && <Badge tone="success">{defaultLabel}</Badge>}
                              <Badge tone={warehouse.active ? "success" : "neutral"}>
                                {warehouse.active ? "Activo" : "Inactivo"}
                              </Badge>
                            </span>
                          </td>
                          {canManage && (
                            <td className={`${tdClass} sm:justify-end`}>
                              <MobileLabel>Acción</MobileLabel>
                              <button type="button" className={compactSecondary}
                                onClick={() => setDialog({ kind: "warehouse", warehouse })}>
                                Editar
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <TablePagination
                page={warehousesPage.page}
                pageSize={warehousesPage.pageSize}
                total={warehousesPage.total}
                totalPages={warehousesPage.totalPages}
                onChangePage={warehousesPage.setPage}
                onChangePageSize={warehousesPage.changePageSize}
              />
            </>
          )}
        </section>
      )}

      {activeTab === "movimientos" && (
        <section role="tabpanel" id={movimientosPanelId} aria-labelledby={movimientosTabId} tabIndex={0} className={panelClass}>
          <MovementsPanel
            action={action}
            canManage={canManage}
            deviceId={device.deviceId}
            deviceStatus={device.status}
            items={items.status === "ready" ? items.value : []}
            warehouses={warehouses.status === "ready" ? warehouses.value : []}
            itemsStatus={items.status}
            warehousesStatus={warehouses.status}
            onRetryCatalog={() => { void loadItems(); void loadWarehouses(); }}
          />
        </section>
      )}

      {activeTab === "compras" && (
        <section role="tabpanel" id={comprasPanelId} aria-labelledby={comprasTabId} tabIndex={0} className={panelClass}>
          <PurchasingPanel
            action={action}
            canManage={canManage}
            canRead={canRead}
            deviceId={device.deviceId}
            deviceStatus={device.status}
            items={items.status === "ready" ? items.value : []}
            itemsStatus={items.status}
            warehouses={warehouses.status === "ready" ? warehouses.value : []}
            warehousesStatus={warehouses.status}
            onRetryCatalog={() => { void loadItems(); void loadWarehouses(); }}
          />
        </section>
      )}

      {activeTab === "alertas" && (
        <section role="tabpanel" id={alertasPanelId} aria-labelledby={alertasTabId} tabIndex={0} className={panelClass}>
          <AlertsPanel
            action={action}
            items={items.status === "ready" ? items.value : []}
            itemsStatus={items.status}
            warehouses={warehouses.status === "ready" ? warehouses.value : []}
            warehousesStatus={warehouses.status}
            onRetryCatalog={() => { void loadItems(); void loadWarehouses(); }}
          />
        </section>
      )}

      {dialog?.kind === "item" && (
        <ItemDialog item={dialog.item} action={action} onClose={() => setDialog(undefined)} onSaved={itemSaved} />
      )}
      {dialog?.kind === "warehouse" && (
        <WarehouseDialog warehouse={dialog.warehouse} action={action}
          onClose={() => setDialog(undefined)} onSaved={warehouseSaved} />
      )}
    </div>
  );
}

function LoadError({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }): ReactNode {
  return (
    <div role="alert" className="rounded-lg border border-error bg-error-bg p-3 text-sm">
      <p>{message}</p>
      <button type="button" className={`${uiButton()} mt-2`} onClick={onRetry}>Reintentar</button>
    </div>
  );
}

function ItemDialog({ action, item, onClose, onSaved }: {
  readonly action: InventoryWorkspaceProps["action"];
  readonly item?: InventoryItemV1 | undefined;
  readonly onClose: () => void;
  readonly onSaved: (item: InventoryItemV1) => void;
}): ReactNode {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const editing = item !== undefined;
  const close = (): void => { if (!saving) onClose(); };

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const sku = String(data.get("sku") ?? "").trim();
    const factor = parseInventoryWholeNumber(String(data.get("purchaseUnitFactor") ?? ""), 1);
    const minimum = parseInventoryWholeNumber(String(data.get("minQuantity") ?? ""), 0);
    const active = data.get("active") === "on";
    const unitValue = String(data.get("unitCode") ?? "");
    if (name.length === 0) { setError("Escribe el nombre del insumo."); return; }
    if (name.length > 160) { setError("El nombre no puede pasar de 160 caracteres."); return; }
    if (sku.length > 100) { setError("La clave interna no puede pasar de 100 caracteres."); return; }
    if (factor === undefined) { setError("El factor de compra debe ser un entero mayor o igual a 1."); return; }
    if (minimum === undefined) { setError("El mínimo debe ser un entero mayor o igual a 0."); return; }
    if (!editing && !(INVENTORY_UNITS as readonly string[]).includes(unitValue)) { setError("Elige la unidad base del insumo."); return; }

    setError(undefined);
    setSaving(true);
    const payload = editing
      ? { active, id: item.id, minQuantity: minimum, name, purchaseUnitFactor: factor, sku: sku === "" ? null : sku }
      : { active, minQuantity: minimum, name, purchaseUnitFactor: factor, sku: sku === "" ? null : sku, unitCode: unitValue };
    void (async () => {
      try {
        const reply = editing ? await action("updateItem", payload) : await action("createItem", payload);
        if (reply.ok && "item" in reply) {
          setSaving(false);
          onSaved(reply.item);
          return;
        }
        setError(reply.ok ? SAVE_ERRORS.unavailable : SAVE_ERRORS[reply.error]);
      } catch {
        setError(SAVE_ERRORS.unavailable);
      }
      setSaving(false);
    })();
  }

  return (
    <InventoryModal title={editing ? "Editar insumo" : "Nuevo insumo"} onClose={close}>
      <form onSubmit={submit} className="mt-4 grid gap-3" aria-busy={saving}>
        <fieldset className={fieldsetClass}>
          <legend className={legendClass}>Datos del insumo</legend>
          <Field className="grid gap-1 text-sm" hint="Nombre con el que el equipo reconoce el insumo." label="Nombre">
            {(id) => <input id={id} name="name" className={inputClass} defaultValue={item?.name ?? ""} maxLength={160}
              required autoComplete="off" disabled={saving} />}
          </Field>
          <Field className="grid gap-1 text-sm" hint="Clave del proveedor o interna. Puede quedar vacía." label="Clave interna (opcional)">
            {(id) => <input id={id} name="sku" className={inputClass} defaultValue={item?.sku ?? ""} maxLength={100}
              autoComplete="off" disabled={saving} />}
          </Field>
          {editing ? (
            <p className="text-sm text-text-muted">
              Unidad: {inventoryUnitLabel(item.unitCode)}. No se puede cambiar después de crear el insumo.
            </p>
          ) : (
            <Field className="grid gap-1 text-sm" hint="Unidad base con la que se descuenta el inventario." label="Unidad base">
              {(id) => (
                <select id={id} name="unitCode" className={`${inputClass} max-w-xs`} defaultValue="g" disabled={saving}>
                  {INVENTORY_UNITS.map((unit) => (
                    <option key={unit} value={unit}>{inventoryUnitLabel(unit)}</option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </fieldset>
        <fieldset className={fieldsetClass}>
          <legend className={legendClass}>Compra y control</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="grid gap-1 text-sm"
              hint="Cuántas unidades base trae una unidad de compra. Por ejemplo, 1000 si compras por kilo y usas gramos."
              label="Factor de compra">
              {(id) => <input id={id} name="purchaseUnitFactor" className={numericInputClass} inputMode="numeric" pattern="[0-9]*"
                defaultValue={item === undefined ? "1" : String(item.purchaseUnitFactor)} required disabled={saving} />}
            </Field>
            <Field className="grid gap-1 text-sm"
              hint="Cantidad mínima antes de avisar que hace falta comprar." label="Mínimo">
              {(id) => <input id={id} name="minQuantity" className={numericInputClass} inputMode="numeric" pattern="[0-9]*"
                defaultValue={item === undefined ? "0" : String(item.minQuantity)} required disabled={saving} />}
            </Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="active" className={checkboxClass} defaultChecked={item?.active ?? true} disabled={saving} />
            <span>Insumo activo</span>
          </label>
        </fieldset>
        {error !== undefined && <p role="alert" className="rounded-lg bg-error-bg p-3 text-sm">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={uiButton()} onClick={close} disabled={saving}>Cancelar</button>
          <button type="submit" className={uiButton("primary")} disabled={saving}>
            {saving ? "Guardando…" : editing ? "Guardar insumo" : "Crear insumo"}
          </button>
        </div>
      </form>
    </InventoryModal>
  );
}

function WarehouseDialog({ action, warehouse, onClose, onSaved }: {
  readonly action: InventoryWorkspaceProps["action"];
  readonly warehouse?: InventoryWarehouseV1 | undefined;
  readonly onClose: () => void;
  readonly onSaved: (warehouse: InventoryWarehouseV1) => void;
}): ReactNode {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const defaultId = useId();
  const editing = warehouse !== undefined;
  const close = (): void => { if (!saving) onClose(); };

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const active = data.get("active") === "on";
    const isDefault = data.get("isDefault") === "on";
    if (name.length === 0) { setError("Escribe el nombre del almacén."); return; }
    if (name.length > 160) { setError("El nombre no puede pasar de 160 caracteres."); return; }
    if (isDefault && !active) {
      setError("Un almacén inactivo no puede ser el predeterminado para consumo por venta.");
      return;
    }

    setError(undefined);
    setSaving(true);
    const payload = editing ? { active, id: warehouse.id, isDefault, name } : { active, isDefault, name };
    void (async () => {
      try {
        const reply = editing ? await action("updateWarehouse", payload) : await action("createWarehouse", payload);
        if (reply.ok && "warehouse" in reply) {
          setSaving(false);
          onSaved(reply.warehouse);
          return;
        }
        setError(reply.ok ? SAVE_ERRORS.unavailable : SAVE_ERRORS[reply.error]);
      } catch {
        setError(SAVE_ERRORS.unavailable);
      }
      setSaving(false);
    })();
  }

  return (
    <InventoryModal title={editing ? "Editar almacén" : "Nuevo almacén"} onClose={close}>
      <form onSubmit={submit} className="mt-4 grid gap-3" aria-busy={saving}>
        <fieldset className={fieldsetClass}>
          <legend className={legendClass}>Datos del almacén</legend>
          <Field className="grid gap-1 text-sm" hint="Nombre del almacén dentro de esta sucursal, por ejemplo Bodega o Cámara fría." label="Nombre">
            {(id) => <input id={id} name="name" className={inputClass} defaultValue={warehouse?.name ?? ""} maxLength={160}
              required autoComplete="off" disabled={saving} />}
          </Field>
        </fieldset>
        <fieldset className={fieldsetClass}>
          <legend className={legendClass}>Estado y consumo</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="active" className={checkboxClass} defaultChecked={warehouse?.active ?? true} disabled={saving} />
            <span>Almacén activo</span>
          </label>
          <div className="flex min-h-11 items-center gap-2 text-sm">
            <input id={defaultId} type="checkbox" name="isDefault" className={checkboxClass}
              defaultChecked={warehouse?.isDefault ?? false} disabled={saving} />
            <label htmlFor={defaultId} className="flex min-h-11 flex-1 items-center">
              Almacén predeterminado para consumo por venta
            </label>
            <FieldHint
              label="Almacén predeterminado para consumo por venta"
              text="Solo puede haber uno por sucursal. Al marcarlo, el almacén anterior deja de serlo y el consumo por venta descuenta de este."
            />
          </div>
        </fieldset>
        {error !== undefined && <p role="alert" className="rounded-lg bg-error-bg p-3 text-sm">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={uiButton()} onClick={close} disabled={saving}>Cancelar</button>
          <button type="submit" className={uiButton("primary")} disabled={saving}>
            {saving ? "Guardando…" : editing ? "Guardar almacén" : "Crear almacén"}
          </button>
        </div>
      </form>
    </InventoryModal>
  );
}
