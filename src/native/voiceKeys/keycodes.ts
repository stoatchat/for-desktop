import {
  type VoiceKeyAction,
  type VoiceKeyBindings,
  HOLD_ACTIONS,
  TOGGLE_ACTIONS,
} from "./types.ts";

/**
 * uiohook keycodes (libuiohook VC_* values) to `KeyboardEvent.code`.
 */
export const UIOHOOK_TO_CODE: Record<number, string> = {
  0x0001: "Escape",
  0x003b: "F1",
  0x003c: "F2",
  0x003d: "F3",
  0x003e: "F4",
  0x003f: "F5",
  0x0040: "F6",
  0x0041: "F7",
  0x0042: "F8",
  0x0043: "F9",
  0x0044: "F10",
  0x0057: "F11",
  0x0058: "F12",
  0x005b: "F13",
  0x005c: "F14",
  0x005d: "F15",
  0x0063: "F16",
  0x0064: "F17",
  0x0065: "F18",
  0x0066: "F19",
  0x0067: "F20",
  0x0068: "F21",
  0x0069: "F22",
  0x006a: "F23",
  0x006b: "F24",

  0x0029: "Backquote",
  0x0002: "Digit1",
  0x0003: "Digit2",
  0x0004: "Digit3",
  0x0005: "Digit4",
  0x0006: "Digit5",
  0x0007: "Digit6",
  0x0008: "Digit7",
  0x0009: "Digit8",
  0x000a: "Digit9",
  0x000b: "Digit0",
  0x000c: "Minus",
  0x000d: "Equal",
  0x000e: "Backspace",

  0x000f: "Tab",
  0x003a: "CapsLock",

  0x001e: "KeyA",
  0x0030: "KeyB",
  0x002e: "KeyC",
  0x0020: "KeyD",
  0x0012: "KeyE",
  0x0021: "KeyF",
  0x0022: "KeyG",
  0x0023: "KeyH",
  0x0017: "KeyI",
  0x0024: "KeyJ",
  0x0025: "KeyK",
  0x0026: "KeyL",
  0x0032: "KeyM",
  0x0031: "KeyN",
  0x0018: "KeyO",
  0x0019: "KeyP",
  0x0010: "KeyQ",
  0x0013: "KeyR",
  0x001f: "KeyS",
  0x0014: "KeyT",
  0x0016: "KeyU",
  0x002f: "KeyV",
  0x0011: "KeyW",
  0x002d: "KeyX",
  0x0015: "KeyY",
  0x002c: "KeyZ",

  0x001a: "BracketLeft",
  0x001b: "BracketRight",
  0x002b: "Backslash",
  0x0027: "Semicolon",
  0x0028: "Quote",
  0x001c: "Enter",
  0x0033: "Comma",
  0x0034: "Period",
  0x0035: "Slash",
  0x0039: "Space",
  0x0e46: "IntlBackslash",

  0x0e37: "PrintScreen",
  0x0046: "ScrollLock",
  0x0e45: "Pause",

  0x0e52: "Insert",
  0x0e53: "Delete",
  0x0e47: "Home",
  0x0e4f: "End",
  0x0e49: "PageUp",
  0x0e51: "PageDown",

  0xe048: "ArrowUp",
  0xe04b: "ArrowLeft",
  0xe04d: "ArrowRight",
  0xe050: "ArrowDown",

  0x0045: "NumLock",
  0x0e35: "NumpadDivide",
  0x0037: "NumpadMultiply",
  0x004a: "NumpadSubtract",
  0x0e0d: "NumpadEqual",
  0x004e: "NumpadAdd",
  0x0e1c: "NumpadEnter",
  0x0053: "NumpadDecimal",
  0x004f: "Numpad1",
  0x0050: "Numpad2",
  0x0051: "Numpad3",
  0x004b: "Numpad4",
  0x004c: "Numpad5",
  0x004d: "Numpad6",
  0x0047: "Numpad7",
  0x0048: "Numpad8",
  0x0049: "Numpad9",
  0x0052: "Numpad0",
  // numpad with num lock off still reports the same physical key
  0xee4f: "Numpad1",
  0xee50: "Numpad2",
  0xee51: "Numpad3",
  0xee4b: "Numpad4",
  0xee4c: "Numpad5",
  0xee4d: "Numpad6",
  0xee47: "Numpad7",
  0xee48: "Numpad8",
  0xee49: "Numpad9",
  0xee52: "Numpad0",
  0xee53: "NumpadDecimal",

  0x002a: "ShiftLeft",
  0x0036: "ShiftRight",
  0x001d: "ControlLeft",
  0x0e1d: "ControlRight",
  0x0038: "AltLeft",
  0x0e38: "AltRight",
  0x0e5b: "MetaLeft",
  0x0e5c: "MetaRight",
  0x0e5d: "ContextMenu",

  0xe022: "MediaPlayPause",
  0xe024: "MediaStop",
  0xe010: "MediaTrackPrevious",
  0xe019: "MediaTrackNext",
  0xe020: "AudioVolumeMute",
  0xe030: "AudioVolumeUp",
  0xe02e: "AudioVolumeDown",

  0x0070: "KanaMode",
  0x0073: "IntlRo",
  0x0079: "Convert",
  0x007d: "IntlYen",
  0x007e: "NumpadComma",
};

/** Generic modifier names and the keys they cover */
export const MODIFIER_SIDES: Record<string, string[]> = {
  Control: ["ControlLeft", "ControlRight"],
  Shift: ["ShiftLeft", "ShiftRight"],
  Alt: ["AltLeft", "AltRight"],
  Meta: ["MetaLeft", "MetaRight"],
};

/** Every physical modifier key */
export const MODIFIER_CODES = new Set(Object.values(MODIFIER_SIDES).flat());

// US layout guesses for binds saved as `event.key` before the web side stored codes
const LEGACY_KEYS: Record<string, string> = {
  " ": "Space",
  "`": "Backquote",
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  ";": "Semicolon",
  "'": "Quote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  Esc: "Escape",
  OS: "Meta",
};

/**
 * Turn a saved key into a `KeyboardEvent.code` (or a generic modifier).
 * Codes pass through, old `event.key` values get a best guess.
 */
export function normaliseKey(key: string): string {
  if (key in MODIFIER_SIDES) return key;
  if (key in LEGACY_KEYS) return LEGACY_KEYS[key];
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return key;
}

// Electron accelerator names where they differ from the code
const ACCELERATOR_KEYS: Record<string, string> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Space: "Space",
  Enter: "Enter",
  Tab: "Tab",
  Escape: "Esc",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  CapsLock: "Capslock",
  NumLock: "Numlock",
  ScrollLock: "Scrolllock",
  PrintScreen: "PrintScreen",
  NumpadAdd: "numadd",
  NumpadSubtract: "numsub",
  NumpadMultiply: "nummult",
  NumpadDivide: "numdiv",
  NumpadDecimal: "numdec",
  MediaPlayPause: "MediaPlayPause",
  MediaStop: "MediaStop",
  MediaTrackPrevious: "MediaPreviousTrack",
  MediaTrackNext: "MediaNextTrack",
  AudioVolumeMute: "VolumeMute",
  AudioVolumeUp: "VolumeUp",
  AudioVolumeDown: "VolumeDown",
};

/** Generic modifier for a code, e.g. "ShiftLeft" -> "Shift" */
function modifierOf(code: string): string | undefined {
  return Object.keys(MODIFIER_SIDES).find(
    (mod) => mod === code || MODIFIER_SIDES[mod].includes(code),
  );
}

/**
 * Electron accelerator for `globalShortcut`, e.g. ["Alt", "ShiftLeft", "KeyM"] -> "Alt+Shift+M".
 * Needs exactly one non-modifier key, so returns undefined otherwise.
 */
export function toAccelerator(keys: string[]): string | undefined {
  const mods = new Set<string>();
  let key: string | undefined;

  for (const code of keys.map(normaliseKey)) {
    const mod = modifierOf(code);
    if (mod) {
      mods.add(mod === "Meta" ? "Super" : mod);
      continue;
    }

    if (key) return;
    if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
    else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
    else if (/^Numpad[0-9]$/.test(code)) key = `num${code.slice(6)}`;
    else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
    else key = ACCELERATOR_KEYS[code];

    if (!key) return;
  }

  if (!key) return;
  return [
    ...["Control", "Alt", "Shift", "Super"].filter((m) => mods.has(m)),
    key,
  ]
    .map((m) => (m === "Control" ? "Ctrl" : m))
    .join("+");
}

// xkb keysym names for the portal's suggested trigger
const KEYSYMS: Record<string, string> = {
  Backquote: "grave",
  Minus: "minus",
  Equal: "equal",
  BracketLeft: "bracketleft",
  BracketRight: "bracketright",
  Backslash: "backslash",
  Semicolon: "semicolon",
  Quote: "apostrophe",
  Comma: "comma",
  Period: "period",
  Slash: "slash",
  Space: "space",
  Enter: "Return",
  Tab: "Tab",
  Escape: "Escape",
  Backspace: "BackSpace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "Page_Up",
  PageDown: "Page_Down",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  CapsLock: "Caps_Lock",
  ScrollLock: "Scroll_Lock",
  Pause: "Pause",
  PrintScreen: "Print",
  NumpadAdd: "KP_Add",
  NumpadSubtract: "KP_Subtract",
  NumpadMultiply: "KP_Multiply",
  NumpadDivide: "KP_Divide",
  NumpadDecimal: "KP_Decimal",
  NumpadEnter: "KP_Enter",
  ShiftLeft: "Shift_L",
  ShiftRight: "Shift_R",
  ControlLeft: "Control_L",
  ControlRight: "Control_R",
  AltLeft: "Alt_L",
  AltRight: "Alt_R",
  MetaLeft: "Super_L",
  MetaRight: "Super_R",
};

/**
 * Suggested trigger for the GlobalShortcuts portal, in the XDG shortcuts
 * format ("CTRL+SHIFT+m"). The desktop can ignore it and ask the user anyway.
 */
export function toPortalTrigger(keys: string[]): string | undefined {
  const codes = keys.map(normaliseKey);
  const mods = new Set<string>();
  const rest: string[] = [];

  for (const code of codes) {
    const mod = modifierOf(code);
    if (mod && codes.length > 1) {
      mods.add(
        { Control: "CTRL", Shift: "SHIFT", Alt: "ALT", Meta: "LOGO" }[mod]!,
      );
    } else {
      rest.push(code);
    }
  }

  if (rest.length !== 1) return;
  const code = rest[0];

  let keysym: string | undefined;
  if (/^Key[A-Z]$/.test(code)) keysym = code.slice(3).toLowerCase();
  else if (/^Digit[0-9]$/.test(code)) keysym = code.slice(5);
  else if (/^Numpad[0-9]$/.test(code)) keysym = `KP_${code.slice(6)}`;
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) keysym = code;
  else if (code in MODIFIER_SIDES) keysym = KEYSYMS[MODIFIER_SIDES[code][0]];
  else keysym = KEYSYMS[code];

  if (!keysym) return;
  return [
    ...["CTRL", "ALT", "SHIFT", "LOGO"].filter((m) => mods.has(m)),
    keysym,
  ].join("+");
}

// Desktops keep the key a user picked per shortcut id and ignore a new
// suggestion, so the key goes in the id and changing it asks again
export const shortcutId = (action: VoiceKeyAction, trigger?: string) =>
  trigger
    ? `${action}.${trigger.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`
    : action;

/** Action a portal shortcut id belongs to */
export const actionOf = (id: unknown): VoiceKeyAction | undefined =>
  typeof id === "string"
    ? [...HOLD_ACTIONS, ...TOGGLE_ACTIONS].find(
        (a) => id === a || id.startsWith(`${a}.`),
      )
    : undefined;

type Variant = [unknown, unknown[]];

/** Actions a BindShortcuts reply (a{sv} with a "shortcuts" list) says have a key */
export const approvedActions = (results: unknown): VoiceKeyAction[] => {
  const entries = (results ?? []) as [string, Variant][];
  const list = (entries.find(([k]) => k === "shortcuts")?.[1]?.[1]?.[0] ??
    []) as [string, [string, Variant][]][];

  return list
    .filter(([, info]) => {
      // a shortcut the user left without a key comes back with an empty one
      const desc = info.find(
        ([k]) => k === "trigger_description",
      )?.[1]?.[1]?.[0];
      return desc !== "";
    })
    .map(([id]) => actionOf(id))
    .filter((a): a is VoiceKeyAction => !!a);
};

/** Every key uiohook can report, plus the generic modifiers */
const HOOKABLE = new Set([
  ...Object.values(UIOHOOK_TO_CODE),
  ...Object.keys(MODIFIER_SIDES),
]);

/**
 * Only the binds uiohook can actually see, so the rest stay with the page's
 * in-window keys instead of being claimed and never firing
 */
export const hookable = (bindings: VoiceKeyBindings): VoiceKeyBindings =>
  Object.fromEntries(
    Object.entries(bindings).filter(([, keys]) =>
      keys?.every((key) => HOOKABLE.has(normaliseKey(key))),
    ),
  );
