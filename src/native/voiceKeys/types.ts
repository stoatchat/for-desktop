/** Actions that are held, firing on press and release */
export const HOLD_ACTIONS = [
  "voice_push_to_talk",
  "voice_push_to_mute",
] as const;
/** Actions that fire once per press */
export const TOGGLE_ACTIONS = [
  "voice_toggle_mute",
  "voice_toggle_deafen",
] as const;

// action names as types
export type VoiceKeyHoldAction = (typeof HOLD_ACTIONS)[number];
export type VoiceKeyToggleAction = (typeof TOGGLE_ACTIONS)[number];
export type VoiceKeyAction = VoiceKeyHoldAction | VoiceKeyToggleAction;

/**
 * Keys per action, as `KeyboardEvent.code` values ("ControlLeft", "KeyM").
 * "Control", "Shift", "Alt" and "Meta" match either side.
 */
export type VoiceKeyBindings = Partial<Record<VoiceKeyAction, string[]>>;

/** An action going down or up */
export type VoiceKeyEvent = { action: VoiceKeyAction; pressed: boolean };

/** How keys are being listened for */
export type VoiceKeyBackend =
  // uiohook: real key down/up for every action
  | "uiohook"
  // Wayland: GlobalShortcuts portal for every action
  | "portal"
  // globalShortcut only, so toggles work but hold actions don't
  | "shortcuts"
  | "off";

/** What the desktop is doing with the binds, sent to the renderer */
export type VoiceKeyStatus = {
  backend: VoiceKeyBackend;
  /** actions that will actually fire right now */
  active: VoiceKeyAction[];
  /** macOS Accessibility permission, undefined elsewhere */
  permission?: "granted" | "denied";
  error?: string;
};

/** Whether an action is held rather than pressed */
export const isHoldAction = (
  action: VoiceKeyAction,
): action is VoiceKeyHoldAction =>
  (HOLD_ACTIONS as readonly string[]).includes(action);
