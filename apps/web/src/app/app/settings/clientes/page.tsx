import { SETTINGS_HEADING, SETTINGS_PANEL } from "../styles";

export default function CustomerSettingsPage() {
  return (
    <section className={SETTINGS_PANEL} aria-labelledby="settings-customers-title">
      <h2 id="settings-customers-title" className={SETTINGS_HEADING}>Clientes</h2>
      <p className="text-sm text-text-muted">Define qué se pide a tus clientes en su ficha.</p>
      {/* The «Consentimiento de marketing» <SettingSwitch> replaces this text once the API contract exists. */}
      <div>
        <p className="text-sm font-semibold text-text">Consentimiento de marketing</p>
        <p className="text-sm text-text-muted">Esta opción todavía no está disponible.</p>
      </div>
    </section>
  );
}
