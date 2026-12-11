import {
  type WebContents,
  app,
  ipcMain,
  powerMonitor,
  shell,
  systemPreferences,
} from "electron";

import { isWayland } from "../virtualMic.ts";

import { hasHoldBinds, pickBackend } from "./backend.ts";
import { PortalBackend, gnomeRepeat } from "./backends/portal.ts";
import { ShortcutsBackend } from "./backends/shortcuts.ts";
import { UiohookBackend } from "./backends/uiohook.ts";
import {
  type VoiceKeyAction,
  type VoiceKeyBackend,
  type VoiceKeyBackendImpl,
  type VoiceKeyBindings,
  type VoiceKeyEvent,
  type VoiceKeyStatus,
  HOLD_ACTIONS,
  TOGGLE_ACTIONS,
} from "./types.ts";

/** Every action the renderer can bind */
const ACTIONS: readonly string[] = [...HOLD_ACTIONS, ...TOGGLE_ACTIONS];
/** macOS needs Accessibility before uiohook can see keys */
const isMac = process.platform === "darwin";

// current binds, last status sent and the window that asked
let bindings: VoiceKeyBindings = {};
let status: VoiceKeyStatus = { backend: "off", active: [] };
let target: WebContents | undefined;

// the one backend that's currently live, if any
let current: VoiceKeyBackendImpl | undefined;
// the uiohook backend is kept between applies so a failure is remembered
let hook: UiohookBackend | undefined;
// and the portal one, so calls share one D-Bus connection
let portal: PortalBackend | undefined;
// bumped on every apply, so a late portal approval can tell it's stale
let generation = 0;

// macOS permission state
let askedPermission = false;
let permissionPoll: NodeJS.Timeout | undefined;

/** Send a pressed/released event to the window */
const send = (event: VoiceKeyEvent) => {
  if (target && !target.isDestroyed()) target.send("voiceKeys:event", event);
};

/** Whether uiohook may see keys, always true off macOS */
const isTrusted = () =>
  !isMac || systemPreferences.isTrustedAccessibilityClient(false);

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

/** Build a backend of the given kind, reusing the hook and portal instances */
function build(backend: Exclude<VoiceKeyBackend, "off">): VoiceKeyBackendImpl {
  switch (backend) {
    case "uiohook":
      return (hook ??= new UiohookBackend(send));
    case "portal":
      return (portal ??= new PortalBackend(
        send,
        () => {
          // the desktop dropped the session, so set it up again
          if (status.backend === "portal") void update();
        },
        undefined,
        gnomeRepeat,
      ));
    case "shortcuts":
      return new ShortcutsBackend(send);
  }
}

/** Stop the live backend, if any, and hand it back to be reused */
async function detach(): Promise<VoiceKeyBackendImpl | undefined> {
  const previous = current;
  current = undefined;
  if (previous) await previous.stop().catch(() => {});
  return previous;
}

/** Stop the live backend and drop it */
async function stopCurrent() {
  await detach();
}

/**
 * Pick the backend for the current binds and switch to it
 *
 * The only thing that varies per backend is whether it can serve hold actions;
 * everything below is the same for all of them.
 */
async function apply(): Promise<VoiceKeyStatus> {
  const gen = ++generation;
  const trusted = isTrusted();

  // uiohook is unusable once it has failed for a reason permission can't fix
  const preferred = pickBackend(bindings, {
    platform: process.platform,
    isWayland,
    trusted,
    uiohookUsable: hook?.isUsable ?? true,
  });

  // holds need Accessibility, so without it fall back rather than ask twice
  const wantsHook = preferred === "uiohook" && !trusted;
  if (wantsHook && !askedPermission) {
    // the system prompt has a button to open settings
    askedPermission = true;
    systemPreferences.isTrustedAccessibilityClient(true);
  }
  const chosen: VoiceKeyBackend = wantsHook ? "shortcuts" : preferred;

  watchPermission(
    isMac && !trusted && chosen !== "off" && hasHoldBinds(bindings),
  );

  if (chosen === "off") {
    await stopCurrent();
    setStatus({ backend: "off", active: [], permission: permissionState() });
    return status;
  }

  // same kind just gets the new binds, so an unchanged portal session is kept
  if (current?.name !== chosen) {
    await detach();
    current = build(chosen);
  }
  const backend = current;

  try {
    const active = await backend.start(bindings);
    // the portal counts as active even with nothing bound yet, because its
    // dialog may still be unanswered
    setStatus({
      backend: active.length || chosen === "portal" ? chosen : "off",
      active,
      permission: permissionState(),
    });
    if (backend.approval) waitForApproval(backend, gen);
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    console.error(`[voiceKeys] ${chosen} failed`, err);

    // the portal or uiohook didn't start, but globalShortcut can still do the toggles
    await stopCurrent();
    const fallback = build("shortcuts");
    current = fallback;
    // a failed portal still reports "portal" so the page knows why
    setStatus({
      ...status,
      backend: chosen === "portal" ? "portal" : "shortcuts",
      active: await fallback.start(bindings),
      permission: permissionState(),
      error: message,
    });
  }

  return status;
}

/**
 * Update the status once they answer the dialog, or fall back if they refuse.
 * Ignored if a newer apply happened, and not awaited
 */
function waitForApproval(backend: VoiceKeyBackendImpl, gen: number) {
  backend.approval!().then(
    (active) => {
      if (gen !== generation || !active) return;
      setStatus({ ...status, active });
    },
    (err) => {
      if (gen !== generation) return;
      console.error(`[voiceKeys] ${backend.name} was refused`, err);
      // refused, so fall back to globalShortcut through the queue
      queue = queue
        .then(async () => {
          if (gen !== generation) return;
          await stopCurrent();
          current = build("shortcuts");
          setStatus({
            ...status,
            active: await current.start(bindings),
            error: (err as Error).message ?? String(err),
          });
        })
        .catch((err) => console.error("[voiceKeys] fallback failed", err));
    },
  );
}

const permissionState = () =>
  isMac ? (isTrusted() ? "granted" : "denied") : undefined;

// keep updates in order, starting a backend is async
let queue: Promise<unknown> = Promise.resolve();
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
  permission: permissionState(),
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
  await stopCurrent();
  powerMonitor.off("lock-screen", releaseHeld);
  powerMonitor.off("suspend", releaseHeld);
}

// key ups can go missing while the screen is locked or the machine sleeps
const releaseHeld = () => current?.releaseHeld();

app.whenReady().then(() => {
  powerMonitor.on("lock-screen", releaseHeld);
  powerMonitor.on("suspend", releaseHeld);
});
