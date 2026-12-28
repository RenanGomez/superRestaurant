/** Sections of Configuración and which one a path is showing. */
import { SETTINGS_PATH } from "./back-target";

export interface SettingsSection {
  readonly href: string;
  readonly label: string;
  readonly description: string;
}

const GENERAL_PATH = `${SETTINGS_PATH}/general`;

const SECTIONS: readonly SettingsSection[] = [
  { href: GENERAL_PATH, label: "General", description: "Restaurante y sucursal activa" },
  { href: `${SETTINGS_PATH}/clientes`, label: "Clientes", description: "Datos que se piden a tus clientes" },
  { href: `${SETTINGS_PATH}/entregas`, label: "Entregas", description: "Cobertura de entrega a domicilio" },
  { href: `${SETTINGS_PATH}/conexion`, label: "Conexión", description: "Estado de conexión y sincronización" },
  { href: `${SETTINGS_PATH}/cuenta`, label: "Cuenta", description: "Tu correo y cierre de sesión" },
];

const SYSTEM_SECTION: SettingsSection = { href: `${SETTINGS_PATH}/sistema`, label: "Sistema", description: "Administración global de restaurantes" };

export function visibleSettingsSections(canAccessSystemAdmin: boolean): readonly SettingsSection[] {
  return canAccessSystemAdmin ? [...SECTIONS, SYSTEM_SECTION] : SECTIONS;
}

/** The index shows General beside the sidebar, so General is the current one there. */
export function isCurrentSettingsSection(pathname: string, href: string): boolean {
  return pathname === href || (pathname === SETTINGS_PATH && href === GENERAL_PATH);
}
