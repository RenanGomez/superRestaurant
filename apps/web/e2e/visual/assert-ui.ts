import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Page } from "@playwright/test";

import {
  assertVisualSnapshot,
  insetsFromPseudo,
  mergeControlInsets,
  type PseudoStyle,
  type VisualControl,
  type VisualSnapshot,
} from "../../src/lib/visual-assert.ts";

interface VisualTracker {
  readonly consoleErrors: string[];
  readonly networkFailures: string[];
  readonly dialogCalls: string[];
}

interface RawControl {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
  readonly before: PseudoStyle;
  readonly after: PseudoStyle;
}

interface RawSnapshot {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly scrollWidth: number;
  readonly controls: RawControl[];
  readonly focusedOutline: string | null;
}

const CONTROL_SELECTOR =
  'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';

const trackers = new WeakMap<Page, VisualTracker>();
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const CAPTURE_DIR = resolve(REPO_ROOT, "docs/agentic/visual-m2");

/**
 * Optional per-call capture folder (repo-relative, e.g. `docs/agentic/visual-verify-2026-11-26`).
 * It is passed explicitly instead of mutating module state, so a spec cannot change where another
 * spec writes its screenshots when Playwright reuses the worker.
 */
export interface VisualCaptureOptions {
  readonly captureDir?: string;
}

export function trackVisualUi(page: Page): VisualTracker {
  const existing = trackers.get(page);
  if (existing !== undefined) return existing;
  const tracker: VisualTracker = { consoleErrors: [], networkFailures: [], dialogCalls: [] };
  page.on("console", (message) => {
    if (message.type() === "error") tracker.consoleErrors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      tracker.networkFailures.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText ?? "";
    if (failure.includes("net::ERR_ABORTED") || failure.includes("ERR_INTERNET_DISCONNECTED")) return;
    tracker.networkFailures.push(`${request.method()} ${request.url()} ${failure}`);
  });
  page.on("dialog", (dialog) => {
    tracker.dialogCalls.push(dialog.type());
    void dialog.dismiss().catch(() => undefined);
  });
  trackers.set(page, tracker);
  return tracker;
}

async function readSnapshot(page: Page): Promise<RawSnapshot> {
  // `next dev` injects portals (dev indicator, route announcer). Tab can land in them and they have no
  // focus ring, which is not app UI: skip them and focus the first real control of the page.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.keyboard.press("Tab").catch(() => undefined);
    const inApp = await page.evaluate(() => {
      const active = document.activeElement;
      if (active === null || active === document.body || active === document.documentElement) return false;
      return active.closest("nextjs-portal") === null && active.id !== "__next-route-announcer__";
    }).catch(() => false);
    if (inApp) break;
  }
  return page.evaluate((selector) => {
    function accessibleName(element: Element): string {
      const ariaLabel = element.getAttribute("aria-label");
      if (ariaLabel !== null && ariaLabel.trim() !== "") return ariaLabel.trim();
      const labelledBy = element.getAttribute("aria-labelledby");
      if (labelledBy !== null) {
        const text = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (text !== "") return text;
      }
      if (
        element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement
      ) {
        const labels = Array.from(element.labels ?? [])
          .map((label) => label.textContent ?? "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (labels !== "") return labels;
        if (
          element instanceof HTMLInputElement &&
          (element.type === "submit" || element.type === "button" || element.type === "reset")
        ) {
          return element.value.trim();
        }
        if (element instanceof HTMLInputElement && element.placeholder.trim() !== "") {
          return element.placeholder.trim();
        }
      }
      const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text !== "") return text;
      return (element.getAttribute("title") ?? "").trim();
    }

    function pseudoStyle(element: Element, pseudo: "::before" | "::after"): PseudoStyle {
      const style = window.getComputedStyle(element, pseudo);
      return {
        content: style.content,
        position: style.position,
        pointerEvents: style.pointerEvents,
        inset: style.inset,
        top: style.top,
        right: style.right,
        bottom: style.bottom,
        left: style.left,
      };
    }

    const controls: RawControl[] = [];
    for (const element of document.querySelectorAll(selector)) {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const visible =
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.opacity !== "0" &&
        rect.width > 0 &&
        rect.height > 0 &&
        element.getClientRects().length > 0;
      controls.push({
        name: accessibleName(element),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        visible,
        before: pseudoStyle(element, "::before"),
        after: pseudoStyle(element, "::after"),
      });
    }

    const active = document.activeElement;
    let focusedOutline: string | null = null;
    if (active !== null && active !== document.body && active !== document.documentElement) {
      const style = window.getComputedStyle(active);
      focusedOutline = `outline: ${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}; box-shadow: ${style.boxShadow}`;
    }

    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      controls,
      focusedOutline,
    };
  }, CONTROL_SELECTOR);
}

export async function assertVisualUi(
  page: Page,
  label: string,
  options: VisualCaptureOptions = {},
): Promise<void> {
  const tracker = trackVisualUi(page);
  const raw = await readSnapshot(page);
  const controls: VisualControl[] = raw.controls.map((control) => {
    const insets = mergeControlInsets(
      insetsFromPseudo(control.before),
      insetsFromPseudo(control.after),
    );
    return {
      name: control.name,
      width: control.width,
      height: control.height,
      visible: control.visible,
      insetLeft: insets.left,
      insetTop: insets.top,
      insetRight: insets.right,
      insetBottom: insets.bottom,
    };
  });
  const snapshot: VisualSnapshot = {
    viewportWidth: raw.viewportWidth,
    viewportHeight: raw.viewportHeight,
    scrollWidth: raw.scrollWidth,
    controls,
    consoleErrors: [...tracker.consoleErrors],
    networkFailures: [...tracker.networkFailures],
    dialogCalls: [...tracker.dialogCalls],
    focusedOutline: raw.focusedOutline,
  };
  const directory = options.captureDir === undefined ? CAPTURE_DIR : resolve(REPO_ROOT, options.captureDir);
  mkdirSync(directory, { recursive: true });
  const screenshotPath = resolve(directory, `${label}-${snapshot.viewportWidth}.png`);
  mkdirSync(dirname(screenshotPath), { recursive: true });
  // `caret: "hide"` (the default) injects `caret-color: transparent` into the DOM; if the capture
  // races React hydration, that mutation is reported as a hydration mismatch. `initial` leaves the
  // DOM untouched and the captures are not pixel-diffed.
  await page.screenshot({ path: screenshotPath, fullPage: true, caret: "initial" });
  assertVisualSnapshot(snapshot);
}
