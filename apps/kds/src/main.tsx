import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@supabase/supabase-js";

import { App } from "./App.js";
import { KDS_CONFIGURATION_USER_MESSAGE, KdsConfigurationError, loadKdsConfig } from "./config.js";
import "./styles.css";

const root = document.getElementById("root");
if (root === null) throw new Error("KDS_ROOT_MISSING");

function renderFatalError(container: HTMLElement, message: string): void {
  const main = document.createElement("main");
  main.className = "fatal";

  const heading = document.createElement("h1");
  heading.textContent = "Pantalla de cocina sin configurar";

  const paragraph = document.createElement("p");
  paragraph.textContent = message;

  main.append(heading, paragraph);
  container.replaceChildren(main);
}

async function bootstrap(container: HTMLElement): Promise<void> {
  try {
    const config = await loadKdsConfig(import.meta.env);
    const supabase = createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { autoRefreshToken: true, detectSessionInUrl: false, persistSession: true },
    });
    createRoot(container).render(<StrictMode><App config={config} supabase={supabase} /></StrictMode>);
  } catch (error) {
    const message = error instanceof KdsConfigurationError ? error.userMessage : KDS_CONFIGURATION_USER_MESSAGE;
    renderFatalError(container, message);
  }
}

void bootstrap(root);
