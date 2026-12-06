import { MODIFIER_SIDES, modifierOf, normaliseKey } from "../keys.ts";
import { type VoiceKeyAction, HOLD_ACTIONS, TOGGLE_ACTIONS } from "../types.ts";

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
