import type { ReactNode } from "react";
import { redirect } from "next/navigation";

import { getRequestSession } from "../../../../lib/request-context";
import { Field } from "../../../../components/field-hint";
import { getServerEnv } from "../../../../env";
import { listSystemRestaurants } from "../../../../lib/system-onboarding";
import { createRestaurantAction, disableRestaurantAction } from "./actions";

export const dynamic = "force-dynamic";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const INPUT = "h-11 min-h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text";
const TABLE_HEADER = "bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text";
const TABLE_ROW = "grid grid-cols-1 gap-2 border-b border-border/70 px-3 py-3 last:border-b-0 sm:table-row sm:h-11 sm:px-0 sm:py-0";
const TABLE_CELL = "flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2";
const MOBILE_LABEL = "text-xs text-text-muted sm:hidden";

export default async function SystemRestaurantsPage({ searchParams }: { readonly searchParams: Promise<Readonly<Record<string, string | undefined>>> }): Promise<ReactNode> {
  const session = await getRequestSession();
  if (session === null) redirect("/login");
  const restaurants = await listSystemRestaurants(session.access_token, getServerEnv().apiBaseUrl);
  const params = await searchParams;

  if (restaurants === undefined) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <p role="alert" className="rounded-lg border border-error bg-error-bg p-4 text-[13px] text-text">
          No tienes autorización de administrador global o el servicio no está disponible.
        </p>
      </main>
    );
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">Consola de sistema</p>
        <h1 className="font-heading text-2xl font-bold text-text">Restaurantes</h1>
        <p className="mt-1 text-sm text-text-muted">Provisiona tenants con invitación por correo y semilla mínima auditable.</p>
      </header>

      {params.created === "1" && (
        <p role="status" className="rounded-lg border border-success bg-success-bg px-3 py-2.5 text-[13px] text-text">
          Restaurante creado. La invitación quedó pendiente.
        </p>
      )}
      {params.disabled === "1" && (
        <p role="status" className="rounded-lg border border-success bg-success-bg px-3 py-2.5 text-[13px] text-text">
          Restaurante desactivado con motivo.
        </p>
      )}
      {params.error === "1" && (
        <p role="alert" className="rounded-lg border border-error bg-error-bg px-3 py-2.5 text-[13px] text-text">
          No se completó la operación; revisa el estado y la auditoría.
        </p>
      )}

      <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <form action={createRestaurantAction} className="grid content-start gap-3 rounded-xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="font-heading text-[16px] font-semibold text-text">Nuevo restaurante</h2>
          <Field id="new-restaurantName" className="grid gap-1 text-[13px] text-text" hint="Nombre comercial del restaurante nuevo." label="Nombre">
            <input
              id="new-restaurantName"
              required
              name="restaurantName"
              defaultValue="Vittorinos Pizza"
              className={`${INPUT} ${FOCUS}`}
            />
          </Field>
          <Field id="new-branchName" className="grid gap-1 text-[13px] text-text" hint="Primera sucursal del restaurante; después se pueden agregar más." label="Sucursal">
            <input
              id="new-branchName"
              required
              name="branchName"
              defaultValue="Sucursal Navojoa"
              className={`${INPUT} ${FOCUS}`}
            />
          </Field>
          <Field id="new-managerEmail" className="grid gap-1 text-[13px] text-text" hint="Correo de la persona que administrará el restaurante; recibe una invitación para crear su acceso." label="Manager (invitación)">
            <input
              id="new-managerEmail"
              required
              type="email"
              name="managerEmail"
              defaultValue="emmanuel.rgomez@gmail.com"
              className={`${INPUT} ${FOCUS}`}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,9rem)]">
            <Field id="new-timeZone" className="grid gap-1 text-[13px] text-text" hint="Zona horaria de la sucursal; define cuándo empieza y termina el día en los reportes." label="Zona horaria">
              <select
                id="new-timeZone"
                name="timeZone"
                defaultValue="America/Hermosillo"
                className={`${INPUT} font-medium`}
              >
                <option>America/Hermosillo</option>
                <option>America/Mexico_City</option>
                <option>America/Tijuana</option>
              </select>
            </Field>
            <Field id="new-currency" className="grid gap-1 text-[13px] text-text" hint="Moneda en que se manejan precios y cobros del restaurante. No se cambia después de crearlo." label="Moneda">
              <select
                id="new-currency"
                name="currency"
                defaultValue="MXN"
                className={`${INPUT} font-medium`}
              >
                <option>MXN</option>
                <option>USD</option>
              </select>
            </Field>
          </div>
          <p className="text-xs text-text-muted">
            Perfil: <strong className="font-semibold text-text">development_minimal_v1</strong> (turno, zona, dos mesas y producto de prueba).
          </p>
          <div>
            <button
              type="submit"
              className={`inline-flex min-h-11 items-center justify-center rounded-lg border border-accent bg-accent px-4 text-sm font-semibold text-white transition-colors hover:border-accent-hover hover:bg-accent-hover ${FOCUS}`}
            >
              Preflight y confirmar
            </button>
          </div>
        </form>

        <section className="min-w-0 rounded-xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="font-heading text-[16px] font-semibold text-text">Restaurantes registrados</h2>
          {restaurants.length === 0 ? (
            <p className="mt-3 text-[13px] text-text-muted">Aún no hay restaurantes.</p>
          ) : (
            <div className="mt-3 min-w-0 overflow-hidden rounded-lg border border-border">
              <table className="block w-full border-collapse text-left text-[13px] sm:table">
                <caption className="sr-only">Restaurantes registrados</caption>
                <thead className="hidden sm:table-header-group">
                  <tr>
                    <th scope="col" className={TABLE_HEADER}>Restaurante</th>
                    <th scope="col" className={TABLE_HEADER}>Zona horaria</th>
                    <th scope="col" className={TABLE_HEADER}>Estado</th>
                    <th scope="col" className={`${TABLE_HEADER} text-right`}>Desactivar</th>
                  </tr>
                </thead>
                <tbody className="block sm:table-row-group">
                  {restaurants.map((restaurant) => (
                    <tr key={restaurant.id} className={TABLE_ROW}>
                      <th
                        scope="row"
                        className={`${TABLE_CELL} text-left font-semibold text-text`}
                      >
                        <span className={MOBILE_LABEL}>Restaurante</span>
                        <span className="min-w-0 break-words">{restaurant.name}</span>
                      </th>
                      <td className={TABLE_CELL}>
                        <span className={MOBILE_LABEL}>Zona horaria</span>
                        <span className="min-w-0 break-words text-text-muted">{restaurant.timeZone}</span>
                      </td>
                      <td className={TABLE_CELL}>
                        <span className={MOBILE_LABEL}>Estado</span>
                        <span className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold text-text ${restaurant.disabledAt === null ? "bg-success-bg" : "bg-error-bg"}`}>
                          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${restaurant.disabledAt === null ? "bg-success" : "bg-error"}`} />
                          {restaurant.disabledAt === null ? "Activo" : "Desactivado"}
                        </span>
                      </td>
                      <td className="min-w-0 sm:table-cell sm:px-3 sm:py-1.5 sm:text-right">
                        {restaurant.disabledAt === null ? (
                          <form action={disableRestaurantAction} className="flex flex-wrap items-center gap-2 sm:justify-end">
                            <span className={MOBILE_LABEL}>Desactivar</span>
                            <input type="hidden" name="restaurantId" value={restaurant.id} />
                            <input
                              required
                              name="reason"
                              placeholder="Motivo de desactivación"
                              aria-label={`Motivo para ${restaurant.name}`}
                              className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 text-xs text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:max-w-[13rem] lg:min-h-9"
                            />
                            <button
                              type="submit"
                              className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-error bg-surface px-2.5 text-xs font-semibold text-error transition-colors hover:bg-error-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9"
                            >
                              Desactivar
                            </button>
                          </form>
                        ) : (
                          <span className="text-xs text-text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
