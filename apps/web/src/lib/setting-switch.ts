/** State of an on/off setting stored by the server: the shown value is always one the server confirmed. */
export interface SettingSwitchState {
  /** `null` until the first successful read. */
  readonly value: boolean | null;
  readonly phase: "loading" | "idle" | "saving";
  readonly failure: { readonly operation: "load" | "save"; readonly message: string } | null;
}

export type SettingSwitchEvent =
  | { readonly type: "load-started" | "save-started" }
  | { readonly type: "confirmed"; readonly value: boolean }
  | { readonly type: "failed"; readonly message: string };

export const INITIAL_SETTING_SWITCH: SettingSwitchState = { value: null, phase: "loading", failure: null };

export function reduceSettingSwitch(state: SettingSwitchState, event: SettingSwitchEvent): SettingSwitchState {
  switch (event.type) {
    case "load-started": return { ...state, phase: "loading", failure: null };
    case "save-started": return { ...state, phase: "saving", failure: null };
    case "confirmed": return { value: event.value, phase: "idle", failure: null };
    case "failed": return { value: state.value, phase: "idle", failure: { operation: state.phase === "saving" ? "save" : "load", message: event.message } };
  }
}
