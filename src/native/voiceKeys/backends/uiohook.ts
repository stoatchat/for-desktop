import type {
  VoiceKeyAction,
  VoiceKeyBackendImpl,
  VoiceKeyBindings,
  VoiceKeyEvent,
} from "../types.ts";
import { KeyMatcher } from "./matcher.ts";
import { UIOHOOK_TO_CODE, hookable } from "./uiohook.keys.ts";

// uiohook-napi is loaded on first use
type UiohookModule = typeof import("uiohook-napi");

/**
 * The global key hook, the only backend that needs no cooperation from the
 * desktop environment. It is blind to native Wayland windows, and on macOS it
 * needs Accessibility before it sees anything.
 */
export class UiohookBackend implements VoiceKeyBackendImpl {
  readonly name = "uiohook" as const;

  private matcher: KeyMatcher;
  private hook?: UiohookModule["uIOhook"];
  private running = false;
  /**
   * Once it fails for a reason permission can't fix, it stays broken for the
   * session, so the selector stops picking it.
   */
  private usable = true;

  constructor(emit: (event: VoiceKeyEvent) => void) {
    this.matcher = new KeyMatcher(emit);
  }

  /** false once it failed to load or start this session */
  get isUsable() {
    return this.usable;
  }

  async start(bindings: VoiceKeyBindings): Promise<VoiceKeyAction[]> {
    this.matcher.setBindings(hookable(bindings));

    try {
      if (!this.hook) {
        const { uIOhook } = (await import("uiohook-napi")) as UiohookModule;
        uIOhook.on("keydown", (e) => {
          const code = UIOHOOK_TO_CODE[e.keycode];
          if (code) this.matcher.keyDown(code);
        });
        uIOhook.on("keyup", (e) => {
          const code = UIOHOOK_TO_CODE[e.keycode];
          if (code) this.matcher.keyUp(code);
        });
        this.hook = uIOhook;
      }

      if (!this.running) {
        this.hook.start();
        this.running = true;
      }
    } catch (err) {
      // nothing is being listened for, so don't report these as live
      this.matcher.setBindings({});
      // permission can still change on macOS, anything else won't fix itself
      if ((err as { code?: string }).code !== "UIOHOOK_ERROR_AXAPI_DISABLED") {
        this.usable = false;
      }
      throw err;
    }

    return this.matcher.actions;
  }

  async stop() {
    if (this.running) {
      try {
        this.hook?.stop();
      } catch (err) {
        console.error("[voiceKeys] failed to stop uiohook", err);
      }
      this.running = false;
    }
    this.matcher.reset();
  }

  releaseHeld() {
    this.matcher.reset();
  }
}
