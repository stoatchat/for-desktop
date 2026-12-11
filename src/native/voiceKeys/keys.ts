/**
 * Shared key vocabulary.
 *
 * Binds arrive as `KeyboardEvent.code`
 */

/** Generic modifier names and the keys they cover */
export const MODIFIER_SIDES: Record<string, string[]> = {
  Control: ["ControlLeft", "ControlRight"],
  Shift: ["ShiftLeft", "ShiftRight"],
  Alt: ["AltLeft", "AltRight"],
  Meta: ["MetaLeft", "MetaRight"],
};
/** Every physical modifier key */
export const MODIFIER_CODES = new Set(Object.values(MODIFIER_SIDES).flat());
/** Generic modifier for a code, e.g. "ShiftLeft" -> "Shift" */
export function modifierOf(code: string): string | undefined {
  return Object.keys(MODIFIER_SIDES).find(
    (mod) => mod === code || MODIFIER_SIDES[mod].includes(code),
  );
}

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
