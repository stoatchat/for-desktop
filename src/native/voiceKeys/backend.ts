import {
  type VoiceKeyBackend,
  type VoiceKeyBindings,
  HOLD_ACTIONS,
} from "./types.ts";

/** What the backend choice depends on */
export type BackendEnv = {
  platform: NodeJS.Platform;
  isWayland: boolean;
  /** macOS Accessibility, ignored elsewhere */
  trusted: boolean;
  /** false once uiohook failed to load or start this session */
  uiohookUsable: boolean;
};

/** Whether push to talk or push to mute has a key */
export const hasHoldBinds = (bindings: VoiceKeyBindings) =>
  HOLD_ACTIONS.some((action) => (bindings[action]?.length ?? 0) > 0);

/** Whether any action has a key */
export const hasAnyBinds = (bindings: VoiceKeyBindings) =>
  Object.values(bindings).some((keys) => (keys?.length ?? 0) > 0);

/**
 * Picks uiohook, the portal or globalShortcut for these binds
 */
export function pickBackend(
  bindings: VoiceKeyBindings,
  env: BackendEnv,
): VoiceKeyBackend {
  if (!hasAnyBinds(bindings)) return "off";

  // uiohook can't see native Wayland windows
  if (env.platform === "linux" && env.isWayland) return "portal";

  if (!env.uiohookUsable) return "shortcuts";

  // toggles alone work through globalShortcut, so don't ask for Accessibility
  // until there's a push to talk / mute bind that actually needs it
  if (env.platform === "darwin" && !env.trusted && !hasHoldBinds(bindings)) {
    return "shortcuts";
  }

  return "uiohook";
}
