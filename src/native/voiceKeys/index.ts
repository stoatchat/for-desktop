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
import { PortalBackend } from "./backends/portal.ts";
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

/** Build a backend of the given kind, reusing the hook instance */
function build(backend: Exclude<VoiceKeyBackend, "off">): VoiceKeyBackendImpl {
  switch (backend) {
    case "uiohook":
      return (hook ??= new UiohookBackend(send));
    case "portal":
      return new PortalBackend(send, () => {
        // the desktop dropped the session, so set it up again
        if (status.backend === "portal") void update();
      });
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

  // always a stop then a start, so a re-apply can't carry state over from the
  // last one. Reuse the stopped instance when the kind didn't change, so a
  // repeat apply doesn't throw away an open portal session
  const previous = await detach();
  current = previous?.name === chosen ? previous : build(chosen);
  if (chosen === "uiohook") hook = current as UiohookBackend;

  try {
    const active = await current.start(bindings);
    // the portal counts as active even with nothing bound yet, because its
    // dialog may still be unanswered
    setStatus({
      backend: active.length || chosen === "portal" ? chosen : "off",
      active,
      permission: permissionState(),
    });
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    console.error(`[voiceKeys] ${chosen} failed`, err);

    // the portal dialog can be cancelled or refused, which is not fatal, and
    // globalShortcut is still worth a go for the toggles there
    await stopCurrent();
    const fallback = build("shortcuts");
    current = fallback;
    // keeps the backend the failed attempt had picked, as before
    setStatus({
      ...status,
      backend: chosen,
      active: await fallback.start(bindings),
      permission: permissionState(),
      error: message,
    });
  }

  return status;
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
}

// key ups can go missing while the screen is locked or the machine sleeps
app.whenReady().then(() => {
  const releaseHeld = () => current?.releaseHeld();
  powerMonitor.on("lock-screen", releaseHeld);
  powerMonitor.on("suspend", releaseHeld);
});
