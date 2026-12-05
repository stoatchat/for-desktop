import { MODIFIER_CODES, MODIFIER_SIDES, normaliseKey } from "./keycodes.ts";
import {
  type VoiceKeyAction,
  type VoiceKeyBindings,
  type VoiceKeyEvent,
  isHoldAction,
} from "./types.ts";

// Hold actions ignore other held keys (PTT while holding W); toggles don't fire
// with extra modifiers, so Ctrl+Shift+M won't also trigger a Shift+M bind.
export class KeyMatcher {
  private binds: [VoiceKeyAction, string[]][] = [];
  private down = new Set<string>();
  private active = new Set<VoiceKeyAction>();
  private emit: (event: VoiceKeyEvent) => void;

  /** emit gets every press and release */
  constructor(emit: (event: VoiceKeyEvent) => void) {
    this.emit = emit;
  }

  /** Swap binds, letting go of anything held under the old ones */
  setBindings(bindings: VoiceKeyBindings) {
    this.releaseAll();
    this.binds = Object.entries(bindings)
      .map(([action, keys]) => [
        action as VoiceKeyAction,
        [...new Set((keys ?? []).map(normaliseKey))],
      ])
      .filter(
        (entry): entry is [VoiceKeyAction, string[]] => entry[1].length > 0,
      );
  }

  /** Actions that have keys */
  get actions() {
    return this.binds.map(([action]) => action);
  }

  /** A key went down, as a `KeyboardEvent.code` */
  keyDown(code: string) {
    // ignore key repeat
    if (this.down.has(code)) return;
    this.down.add(code);

    const hits = this.binds.filter(
      ([action, keys]) =>
        !this.active.has(action) &&
        keys.some((key) => this.matches(key, code)) &&
        keys.every((key) => this.isDown(key)) &&
        (isHoldAction(action) || !this.hasExtraModifiers(keys)),
    );

    // a longer combo wins, so M for push to mute doesn't also fire on Shift+M for mute
    const longest = Math.max(
      0,
      ...hits.filter(([a]) => !isHoldAction(a)).map(([, keys]) => keys.length),
    );

    for (const [action, keys] of hits) {
      if (isHoldAction(action) && keys.length < longest) continue;
      this.active.add(action);
      this.emit({ action, pressed: true });
    }
  }

  /** A key came up */
  keyUp(code: string) {
    if (!this.down.delete(code)) return;

    for (const [action, keys] of this.binds) {
      if (!this.active.has(action)) continue;
      if (keys.every((key) => this.isDown(key))) continue;

      this.active.delete(action);
      this.emit({ action, pressed: false });
    }
  }

  /** forget held keys, e.g. when the hook stops, so nothing gets stuck on */
  reset() {
    this.down.clear();
    this.releaseAll();
  }

  /** Send a release for every held action */
  private releaseAll() {
    for (const action of this.active) {
      this.emit({ action, pressed: false });
    }
    this.active.clear();
  }

  /** Whether a bind key matches a code, generic modifiers match either side */
  private matches(key: string, code: string) {
    return key === code || MODIFIER_SIDES[key]?.includes(code);
  }

  /** Whether a bind key is held */
  private isDown(key: string) {
    return (MODIFIER_SIDES[key] ?? [key]).some((code) => this.down.has(code));
  }

  /** Whether a modifier outside the bind is held */
  private hasExtraModifiers(keys: string[]) {
    return [...this.down].some(
      (code) =>
        MODIFIER_CODES.has(code) &&
        !keys.some((key) => this.matches(key, code)),
    );
  }
}
