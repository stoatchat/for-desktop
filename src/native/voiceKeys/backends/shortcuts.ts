import { globalShortcut } from "electron";

import {
  type VoiceKeyAction,
  type VoiceKeyBackendImpl,
  type VoiceKeyBindings,
  type VoiceKeyEvent,
  TOGGLE_ACTIONS,
} from "../types.ts";
import { toAccelerator } from "./shortcuts.keys.ts";

/**
 * Electron's own global shortcuts.
 *
 * `globalShortcut` only reports a press, never a release, so hold actions
 * can't be served here. It also needs at least one modifier, so a bare `M`
 * bind is not expressible.
 */
export class ShortcutsBackend implements VoiceKeyBackendImpl {
  readonly name = "shortcuts" as const;

  private emit: (event: VoiceKeyEvent) => void;
  private registered: string[] = [];

  constructor(emit: (event: VoiceKeyEvent) => void) {
    this.emit = emit;
  }

  async start(bindings: VoiceKeyBindings): Promise<VoiceKeyAction[]> {
    // swapping binds, so drop the old ones first
    await this.stop();
    const active: VoiceKeyAction[] = [];

    for (const action of TOGGLE_ACTIONS) {
      const keys = bindings[action];
      const accelerator = keys?.length ? toAccelerator(keys) : undefined;
      if (!accelerator) continue;

      try {
        const ok = globalShortcut.register(accelerator, () => {
          // only a press is available, so fire the pair together
          this.emit({ action, pressed: true });
          this.emit({ action, pressed: false });
        });
        if (ok) {
          this.registered.push(accelerator);
          active.push(action);
        } else {
          console.warn(`[voiceKeys] ${accelerator} is taken by something else`);
        }
      } catch (err) {
        console.warn(`[voiceKeys] can't register ${accelerator}`, err);
      }
    }

    return active;
  }

  async stop() {
    for (const accelerator of this.registered) {
      globalShortcut.unregister(accelerator);
    }
    this.registered = [];
  }

  releaseHeld() {
    // nothing can be held, presses are converted to a press/release pair
  }
}
