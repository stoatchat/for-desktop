import {
  type WebContents,
  app,
  globalShortcut,
  ipcMain,
  powerMonitor,
  shell,
  systemPreferences,
} from "electron";

import { isWayland } from "../virtualMic";

import { hasHoldBinds, pickBackend } from "./backend";
import { UIOHOOK_TO_CODE, hookable, toAccelerator } from "./keycodes";
import { KeyMatcher } from "./matcher";
import { PortalShortcuts } from "./portal";
import {
  type VoiceKeyAction,
  type VoiceKeyBackend,
  type VoiceKeyBindings,
  type VoiceKeyEvent,
  type VoiceKeyStatus,
  HOLD_ACTIONS,
  TOGGLE_ACTIONS,
} from "./types";

// uiohook-napi is loaded on first use
type UiohookModule = typeof import("uiohook-napi");

/** Every action the renderer can bind */
const ACTIONS: readonly string[] = [...HOLD_ACTIONS, ...TOGGLE_ACTIONS];
/** macOS needs Accessibility before uiohook can see keys */
const isMac = process.platform === "darwin";

// current binds, last status sent and the window that asked
let bindings: VoiceKeyBindings = {};
let status: VoiceKeyStatus = { backend: "off", active: [] };
let target: WebContents | undefined;

// uiohook gets marked unusable for the session if it fails to load
let uiohook: UiohookModule["uIOhook"] | undefined;
let uiohookUsable = true;
let hookRunning = false;

// globalShortcut registrations and macOS permission state
let shortcuts: string[] = [];
let askedPermission = false;
let permissionPoll: NodeJS.Timeout | undefined;

/** Send a pressed/released event to the window */
const send = (event: VoiceKeyEvent) => {
  if (target && !target.isDestroyed()) target.send("voiceKeys:event", event);
};

// turn uiohook keys or portal signals into those events
const matcher = new KeyMatcher(send);
const portal = new PortalShortcuts(send, () => {
  // the desktop dropped the session, so set it up again
  if (status.backend === "portal") void update();
});

/** Whether uiohook may see keys, always true off macOS */
const isTrusted = () =>
  !isMac || systemPreferences.isTrustedAccessibilityClient(false);

/** Load uiohook if needed and start listening */
async function startHook() {
  if (!uiohook) {
    const { uIOhook } = (await import("uiohook-napi")) as UiohookModule;
    uIOhook.on("keydown", (e) => {
      const code = UIOHOOK_TO_CODE[e.keycode];
      if (code) matcher.keyDown(code);
    });
    uIOhook.on("keyup", (e) => {
      const code = UIOHOOK_TO_CODE[e.keycode];
      if (code) matcher.keyUp(code);
    });
    uiohook = uIOhook;
  }

  if (!hookRunning) {
    uiohook.start();
    hookRunning = true;
  }
}

/** Stop listening and let go of anything held */
function stopHook() {
  if (hookRunning) {
    try {
      uiohook?.stop();
    } catch (err) {
      console.error("[voiceKeys] failed to stop uiohook", err);
    }
    hookRunning = false;
  }
  matcher.reset();
}

/** globalShortcut only gives us key down, so toggles fire press+release together */
function registerShortcuts(): VoiceKeyAction[] {
  const registered: VoiceKeyAction[] = [];

  for (const action of TOGGLE_ACTIONS) {
    const keys = bindings[action];
    const accelerator = keys?.length ? toAccelerator(keys) : undefined;
    if (!accelerator) continue;

    try {
      const ok = globalShortcut.register(accelerator, () => {
        send({ action, pressed: true });
        send({ action, pressed: false });
      });
      if (ok) {
        shortcuts.push(accelerator);
        registered.push(action);
      } else {
        console.warn(`[voiceKeys] ${accelerator} is taken by something else`);
      }
    } catch (err) {
      console.warn(`[voiceKeys] can't register ${accelerator}`, err);
    }
  }

  return registered;
}

/** Drop every globalShortcut we registered */
function unregisterShortcuts() {
  for (const accelerator of shortcuts) globalShortcut.unregister(accelerator);
  shortcuts = [];
}

/** Poll for Accessibility being granted while it's needed */
function watchPermission(on: boolean) {
  if (!on) {
    clearInterval(permissionPoll);
    permissionPoll = undefined;
  } else if (!permissionPoll) {
    // pick up the permission as soon as it's granted, no restart needed
    permissionPoll = setInterval(() => {
      if (isTrusted()) {
        watchPermission(false);
        void update();
      }
    }, 2000);
  }
}

/** Remember the status and tell the window */
function setStatus(next: VoiceKeyStatus) {
  status = next;
  if (target && !target.isDestroyed()) target.send("voiceKeys:status", status);
}

// bumped on every apply so a late portal failure can tell it's stale
let generation = 0;

/** Pick the backend for the current binds and switch to it */
async function apply() {
  const gen = ++generation;
  const trusted = isTrusted();
  let backend: VoiceKeyBackend = pickBackend(bindings, {
    platform: process.platform,
    isWayland,
    trusted,
    uiohookUsable,
  });
  let error: string | undefined;

  if (backend === "uiohook" && !trusted) {
    // ask once per run, the system prompt has a button to open settings
    if (!askedPermission) {
      askedPermission = true;
      systemPreferences.isTrustedAccessibilityClient(true);
    }
    backend = "shortcuts";
  }
  watchPermission(
    isMac && !trusted && backend !== "off" && hasHoldBinds(bindings),
  );

  if (backend !== "portal") await portal.stop();
  unregisterShortcuts();

  let active: VoiceKeyAction[] = [];

  if (backend === "uiohook") {
    matcher.setBindings(hookable(bindings));
    try {
      await startHook();
      active = matcher.actions;
    } catch (err) {
      error = (err as Error).message ?? String(err);
      console.error("[voiceKeys] uiohook failed, using globalShortcut", err);
      // permission can still change on macOS, anything else won't fix itself
      if ((err as { code?: string }).code !== "UIOHOOK_ERROR_AXAPI_DISABLED") {
        uiohookUsable = false;
      }
      backend = "shortcuts";
    }
  }

  if (backend !== "uiohook") stopHook();

  if (backend === "shortcuts") {
    active = registerShortcuts();
  }

  if (backend === "portal") {
    // nothing counts as handled until the desktop says it's bound, so the
    // in-window keys keep working while its dialog is open or if it's cancelled
    portal
      .start(bindings)
      .then((approved) => {
        if (gen === generation && approved)
          setStatus({ ...status, active: approved });
      })
      .catch((err) => {
        console.error("[voiceKeys] GlobalShortcuts portal failed", err);
        if (gen !== generation) return;
        // globalShortcut is worth a go for the toggles, e.g. on older KDE
        setStatus({
          ...status,
          active: registerShortcuts(),
          error: (err as Error).message ?? String(err),
        });
      });
  }

  setStatus({
    backend: active.length || backend === "portal" ? backend : "off",
    active,
    permission: isMac ? (isTrusted() ? "granted" : "denied") : undefined,
    error,
  });
}

// keep updates in order, the portal and permission checks are async
let queue = Promise.resolve();
/** Queue an apply and resolve with the status after it */
function update() {
  queue = queue.then(apply).catch((err) => {
    console.error("[voiceKeys] update failed", err);
  });
  return queue.then(() => status);
}

/** Keep known actions with a few short string keys */
function sanitise(input: unknown): VoiceKeyBindings {
  const out: VoiceKeyBindings = {};
  if (!input || typeof input !== "object") return out;

  for (const [action, keys] of Object.entries(input)) {
    if (!ACTIONS.includes(action) || !Array.isArray(keys)) continue;
    const clean = keys
      .filter((k): k is string => typeof k === "string" && k.length < 32)
      .slice(0, 8);
    if (clean.length) out[action as VoiceKeyAction] = clean;
  }
  return out;
}

/** Send events to this window, and stop when it reloads or closes */
function watchTarget(contents: WebContents) {
  if (target === contents) return;
  target = contents;

  // a reload or crash leaves nobody to send events to, so stop listening
  const clear = () => {
    if (target !== contents) return;
    bindings = {};
    void update();
  };
  contents.on("did-navigate", clear);
  contents.on("render-process-gone", clear);
  contents.once("destroyed", () => {
    clear();
    if (target === contents) target = undefined;
  });
}

ipcMain.handle("voiceKeys:setBindings", (event, input: unknown) => {
  // only the app itself, not something embedded in it
  if (event.senderFrame && event.senderFrame !== event.sender.mainFrame)
    return status;
  watchTarget(event.sender);
  bindings = sanitise(input);
  return update();
});

ipcMain.handle("voiceKeys:getStatus", () => ({
  ...status,
  permission: isMac ? (isTrusted() ? "granted" : "denied") : undefined,
}));

ipcMain.handle("voiceKeys:requestPermission", async () => {
  if (!isMac) return true;
  if (isTrusted()) return true;

  if (!askedPermission) {
    askedPermission = true;
    systemPreferences.isTrustedAccessibilityClient(true);
  } else {
    // macOS only shows its own prompt once, after that send them to settings
    await shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
    );
  }
  if (hasHoldBinds(bindings)) watchPermission(true);
  return false;
});

/** Stop everything before quitting */
export async function destroyVoiceKeys() {
  bindings = {};
  // through the queue, so an update that's mid way can't start things again
  await update();
  watchPermission(false);
  unregisterShortcuts();
  stopHook();
  await portal.stop().catch(() => {});
}

// key ups can go missing while the screen is locked or the machine sleeps
app.whenReady().then(() => {
  const releaseHeld = () => {
    matcher.reset();
    portal.releaseHeld();
  };
  powerMonitor.on("lock-screen", releaseHeld);
  powerMonitor.on("suspend", releaseHeld);
});
