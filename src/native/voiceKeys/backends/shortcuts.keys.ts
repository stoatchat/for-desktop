import { MODIFIER_SIDES, normaliseKey } from "../keys.ts";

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
export function modifierOf(code: string): string | undefined {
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
