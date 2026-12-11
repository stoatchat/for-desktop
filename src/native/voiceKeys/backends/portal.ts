import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  type VoiceKeyAction,
  type VoiceKeyBackendImpl,
  type VoiceKeyBindings,
  type VoiceKeyEvent,
  HOLD_ACTIONS,
  TOGGLE_ACTIONS,
} from "../types.ts";
import {
  actionOf,
  approvedActions,
  shortcutId,
  toPortalTrigger,
} from "./portal.keys.ts";

// minimal typing for the bits of @homebridge/dbus-native we use
type DBusMessage = {
  type: number;
  path?: string;
  interface?: string;
  member?: string;
  body?: unknown[];
};
// and the bus itself
export type DBusBus = {
  invoke(
    msg: {
      destination: string;
      path: string;
      interface: string;
      member: string;
      signature?: string;
      body?: unknown[];
    },
    callback: (err: { message: string } | null, ...res: unknown[]) => void,
  ): void;
  addMatch(rule: string, callback?: (err: unknown) => void): void;
  connection: {
    on(event: "message", cb: (msg: DBusMessage) => void): void;
    on(event: "error", cb: (err: Error) => void): void;
    end(): void;
  };
};

// portal D-Bus names
const PORTAL = "org.freedesktop.portal.Desktop";
const PORTAL_PATH = "/org/freedesktop/portal/desktop";
const SHORTCUTS = "org.freedesktop.portal.GlobalShortcuts";
const REGISTRY = "org.freedesktop.host.portal.Registry";
// must match the installed .desktop file
const APP_ID = "chat.stoat.StoatDesktop";
// D-Bus message type for signals
const SIGNAL = 4;

/** Names the desktop shows for each shortcut */
const LABELS: Record<string, string> = {
  voice_push_to_talk: "Push to talk",
  voice_push_to_mute: "Push to mute",
  voice_toggle_mute: "Toggle mute",
  voice_toggle_deafen: "Toggle deafen",
};

/** Every action the portal can bind */
const ACTIONS: readonly string[] = [...HOLD_ACTIONS, ...TOGGLE_ACTIONS];

// read a value out of a portal results dict (a{sv})
type Variant = [unknown, unknown[]];
const variantValue = (results: unknown, key: string) =>
  ((results as [string, Variant][]) ?? []).find(
    ([k]) => k === key,
  )?.[1]?.[1]?.[0];

// Response codes we hand to waiters whose answer will never come, because a
// newer request replaced theirs or the portal went away
const SUPERSEDED = -1;
const LOST = -2;
// don't wait forever on a portal that never answers,
// except the shortcuts dialog, which waits on the user
const REQUEST_TIMEOUT = 15_000;
// plain method replies should be instant, so give up before a stuck portal
// holds up everything queued behind it, quitting included
const CALL_TIMEOUT = 5_000;

// how long without a key repeat before we count the keys as let go
const MIN_IDLE = 400;

/** Key repeat timings in ms */
export type RepeatSettings = { delay: number; interval: number };

// execFile that hands back a promise
const run = promisify(execFile);

/**
 * GNOME's key repeat settings, so a quick first tap can still let go before
 * we've seen any repeats. Undefined off GNOME or with repeat turned off
 */
export async function gnomeRepeat(): Promise<RepeatSettings | undefined> {
  if (!/GNOME/i.test(process.env.XDG_CURRENT_DESKTOP ?? "")) return;
  // gsettings prints e.g. "uint32 500" or "true"
  const get = async (key: string) =>
    (
      await run(
        "gsettings",
        ["get", "org.gnome.desktop.peripherals.keyboard", key],
        { timeout: 2000 },
      )
    ).stdout
      .trim()
      .replace(/^uint32 /, "");

  try {
    if ((await get("repeat")) !== "true") return;
    const delay = Number(await get("delay"));
    const interval = Number(await get("repeat-interval"));
    if (delay > 0 && interval > 0) return { delay, interval };
  } catch {
    // no gsettings, so we learn the timings from the first held press
  }
}

/** A shortcut that's down, and when the desktop last said so */
type Held = {
  last: number;
  repeats: number;
  timer?: ReturnType<typeof setTimeout>;
};

// request and session tokens, prefixed so we can spot our own
let tokenCounter = 0;
const TOKEN_PREFIX = `stoat_${process.pid}_`;
const token = () => `${TOKEN_PREFIX}${++tokenCounter}`;

/**
 * Voice keys on Wayland through the XDG GlobalShortcuts portal, which
 * (unlike globalShortcut) tells us when the key is let go.
 */
export class PortalBackend implements VoiceKeyBackendImpl {
  readonly name = "portal" as const;

  private bus?: Promise<DBusBus>;
  private session?: string;
  private bound = "";
  private active = new Map<VoiceKeyAction, Held>();
  // GNOME's key repeat timings, once we've seen them
  private repeatDelay?: number;
  private repeatGap?: number;
  // Request responses can race the method reply, so keep them by path
  private responses = new Map<string, [number, unknown]>();
  private waiting = new Map<string, (res: [number, unknown]) => void>();

  // what the desktop approved for the current session, shared by repeat
  // starts so one still waiting on the dialog gets the real answer
  private approved: Promise<VoiceKeyAction[] | undefined> = Promise.resolve([]);

  private emit: (event: VoiceKeyEvent) => void;
  private onLost: () => void;
  private openBus?: () => Promise<DBusBus>;
  // where to read the desktop's key repeat timings, and the read itself
  private repeatSettings?: () => Promise<RepeatSettings | undefined>;
  private readRepeat?: Promise<void>;

  /**
   * emit gets every press and release, onLost runs when the desktop drops
   * the session or the connection without us asking. openBus is for tests.
   */
  constructor(
    emit: (event: VoiceKeyEvent) => void,
    onLost: () => void,
    openBus?: () => Promise<DBusBus>,
    repeatSettings?: () => Promise<RepeatSettings | undefined>,
  ) {
    this.emit = emit;
    this.onLost = onLost;
    this.openBus = openBus;
    this.repeatSettings = repeatSettings;
  }

  // one portal step at a time, or overlapping starts each open a session
  private queue: Promise<unknown> = Promise.resolve();

  /** Run a step once the previous one is done */
  private enqueue<T>(step: () => Promise<T>): Promise<T> {
    const run = this.queue.then(step);
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * Set up the session and ask for the shortcuts, the answer comes from
   * approval(). Throws if there's no portal
   */
  async start(bindings: VoiceKeyBindings): Promise<VoiceKeyAction[]> {
    try {
      await this.enqueue(() => this.bind(bindings));
    } catch (err) {
      // don't keep a half set up session, or the same binds would never retry
      await this.stop();
      throw err;
    }
    return [];
  }

  /** What the desktop approved, undefined if a newer session replaced it */
  approval() {
    return this.approved;
  }

  /** Let go of anything held, e.g. when the screen locks */
  releaseHeld() {
    for (const action of [...this.active.keys()]) this.release(action);
  }

  /** Close the session and let go of anything held */
  stop() {
    return this.enqueue(() => this.close());
  }

  /** Open a session and ask for the shortcuts, unless nothing changed */
  private async bind(bindings: VoiceKeyBindings) {
    const shortcuts = ACTIONS.filter(
      (a) => bindings[a as keyof VoiceKeyBindings]?.length,
    ).map((action) => {
      const options: [string, [string, string]][] = [
        ["description", ["s", LABELS[action]]],
      ];
      const trigger = toPortalTrigger(
        bindings[action as keyof VoiceKeyBindings]!,
      );
      if (trigger) options.push(["preferred_trigger", ["s", trigger]]);
      return [shortcutId(action as VoiceKeyAction, trigger), options];
    });

    // the desktop remembers what the user picked per shortcut id, so only
    // start a new session (and maybe a new dialog) when the set changes
    const key = JSON.stringify(shortcuts);
    if (this.session && key === this.bound) return;
    await this.close();
    if (!shortcuts.length) return;

    const bus = await this.connect();
    await this.learnRepeat();
    await this.call(
      bus,
      "org.freedesktop.DBus.Properties",
      PORTAL_PATH,
      "Get",
      "ss",
      [SHORTCUTS, "version"],
    );

    const created = await this.request(bus, "CreateSession", "a{sv}", [
      [
        ["handle_token", ["s", token()]],
        ["session_handle_token", ["s", token()]],
      ],
    ]);
    const [code, results] = await created.response;
    if (code !== 0) throw new Error(`CreateSession failed (${code})`);
    this.session = variantValue(results, "session_handle") as string;
    this.bound = key;

    const bound = await this.request(
      bus,
      "BindShortcuts",
      "oa(sa{sv})sa{sv}",
      [this.session, shortcuts, "", [["handle_token", ["s", token()]]]],
      false,
    );
    this.approved = bound.response.then(([code, results]) => {
      // replaced by a newer request, or the portal went away
      if (code < 0) return undefined;
      if (code === 2) throw new Error("BindShortcuts failed");
      // 1 means the dialog was closed, so only what was bound before works
      return approvedActions(results);
    });
    // checked by whoever awaits it, this just stops an unhandled warning
    this.approved.catch(() => {});
  }

  /** Close the current session, if there is one */
  private async close() {
    this.releaseHeld();
    this.approved = Promise.resolve([]);

    // nobody's waiting on the old session's dialog any more
    for (const resolve of this.waiting.values())
      resolve([SUPERSEDED, undefined]);
    this.waiting.clear();
    this.responses.clear();

    const session = this.session;
    this.session = undefined;
    this.bound = "";
    if (session && this.bus) {
      await this.call(
        await this.bus,
        "org.freedesktop.portal.Session",
        session,
        "Close",
      ).catch(() => {});
    }
    const bus = this.bus;
    this.bus = undefined;
    if (bus) await bus.then((b) => b.connection.end()).catch(() => {});
  }

  // shared so overlapping starts don't open a second connection
  private connect(): Promise<DBusBus> {
    this.bus ??= this.open().catch((err) => {
      this.bus = undefined;
      throw err;
    });
    return this.bus;
  }

  /** Connect to the session bus and register our app id */
  private async open(): Promise<DBusBus> {
    const bus = this.openBus
      ? await this.openBus()
      : await import("@homebridge/dbus-native").then((mod) =>
          (
            (mod.default ?? mod) as unknown as { sessionBus(): DBusBus }
          ).sessionBus(),
        );
    bus.connection.on("error", (err) => {
      console.error("[voiceKeys] D-Bus connection error", err);
      this.bus = undefined;
      this.lost();
    });
    bus.connection.on("message", (msg) => this.onMessage(msg));
    bus.addMatch(
      "type='signal',interface='org.freedesktop.portal.Request',member='Response'",
    );
    bus.addMatch(`type='signal',interface='${SHORTCUTS}'`);
    bus.addMatch(
      "type='signal',interface='org.freedesktop.portal.Session',member='Closed'",
    );
    // a portal restart drops every session without saying so
    bus.addMatch(
      `type='signal',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0='${PORTAL}'`,
    );

    // unsandboxed apps have to say who they are before any portal call
    // (xdg-desktop-portal 1.19+); older portals and Flatpak just reject it
    await this.call(bus, REGISTRY, PORTAL_PATH, "Register", "sa{sv}", [
      APP_ID,
      [],
    ]).catch(() => {});

    return bus;
  }

  /** The desktop dropped our session, so let go and let the owner rebuild */
  private lost() {
    const busy = !!this.session || this.waiting.size > 0;

    // answers to requests in flight will never come, so don't leave them hanging
    for (const resolve of this.waiting.values()) resolve([LOST, undefined]);
    this.waiting.clear();
    this.responses.clear();
    if (!busy) return;

    this.releaseHeld();
    this.session = undefined;
    this.bound = "";
    this.approved = Promise.resolve([]);
    this.onLost();
  }

  /** Route portal replies and shortcut signals */
  private onMessage(msg: DBusMessage) {
    if (msg.type !== SIGNAL || !msg.path) return;

    if (
      msg.interface === "org.freedesktop.portal.Request" &&
      msg.member === "Response"
    ) {
      const res = [msg.body?.[0] as number, msg.body?.[1]] as [number, unknown];
      const resolve = this.waiting.get(msg.path);
      if (resolve) {
        this.waiting.delete(msg.path);
        resolve(res);
      } else if (msg.path.includes(`/${TOKEN_PREFIX}`)) {
        // only ours, other apps' requests can show up here too
        this.responses.set(msg.path, res);
      }
      return;
    }

    if (
      msg.interface === "org.freedesktop.portal.Session" &&
      msg.member === "Closed"
    ) {
      if (msg.path === this.session) this.lost();
      return;
    }

    if (
      msg.interface === "org.freedesktop.DBus" &&
      msg.member === "NameOwnerChanged"
    ) {
      // [name, old owner, new owner]; the portal starting up isn't a loss
      if (msg.body?.[0] === PORTAL && msg.body?.[1]) this.lost();
      return;
    }

    // GNOME also sends ShortcutsChanged here, with the whole list instead of an id
    if (msg.interface !== SHORTCUTS || msg.body?.[0] !== this.session) return;
    if (msg.member !== "Activated" && msg.member !== "Deactivated") return;
    const action = actionOf(msg.body?.[1]);
    if (!action) return;

    if (msg.member === "Activated") this.press(action);
    else this.release(action);
  }

  /**
   * GNOME skips Deactivated if the modifier comes up first, but repeats
   * Activated while held, so let go once the repeats stop
   */
  private press(action: VoiceKeyAction) {
    const now = Date.now();
    const held = this.active.get(action);

    if (!held) {
      this.active.set(action, { last: now, repeats: 0 });
      this.emit({ action, pressed: true });
      // the first repeat comes after a longer delay
      if (this.repeatDelay) this.watch(action, this.repeatDelay + this.idle());
      return;
    }

    // a long gap is a fresh press after a missed Deactivated, not a repeat
    const gap = now - held.last;
    if (gap < 2000) {
      if (held.repeats++) this.repeatGap = gap;
      else this.repeatDelay = gap;
    }
    held.last = now;
    this.watch(action, this.idle());
  }

  /** Let go of an action if it's down */
  private release(action: VoiceKeyAction) {
    const held = this.active.get(action);
    if (!held) return;
    clearTimeout(held.timer);
    this.active.delete(action);
    this.emit({ action, pressed: false });
  }

  /** Let go after this long unless the desktop says it's still down */
  private watch(action: VoiceKeyAction, ms: number) {
    const held = this.active.get(action)!;
    clearTimeout(held.timer);
    held.timer = setTimeout(() => this.release(action), ms);
  }

  /**
   * How long a gap in the repeats has to be to count as let go. Until we've
   * seen the repeat rate, go by the delay so slow repeat settings still work
   */
  private idle() {
    return Math.max(MIN_IDLE, (this.repeatGap ?? this.repeatDelay ?? 0) * 4);
  }

  /** Start from the desktop's repeat timings, once, if we can read them */
  private learnRepeat() {
    this.readRepeat ??= (this.repeatSettings?.() ?? Promise.resolve())
      .then((settings) => {
        if (!settings) return;
        this.repeatDelay ??= settings.delay;
        this.repeatGap ??= settings.interval;
      })
      .catch(() => {});
    return this.readRepeat;
  }

  private call(
    bus: DBusBus,
    iface: string,
    path: string,
    member: string,
    signature?: string,
    body?: unknown[],
  ) {
    return new Promise<unknown[]>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${member} timed out`)),
        CALL_TIMEOUT,
      );
      bus.invoke(
        {
          destination: PORTAL,
          path,
          interface: iface,
          member,
          signature,
          body,
        },
        (err, ...res) => {
          clearTimeout(timer);
          if (err) reject(new Error(err.message || String(err)));
          else resolve(res);
        },
      );
    });
  }

  /**
   * Call a portal method that answers later through a Request object.
   * Resolves once the call is made, with the answer still to come.
   */
  private async request(
    bus: DBusBus,
    member: string,
    signature: string,
    body: unknown[],
    timeout = true,
  ) {
    const [handle] = (await this.call(
      bus,
      SHORTCUTS,
      PORTAL_PATH,
      member,
      signature,
      body,
    )) as [string];

    const early = this.responses.get(handle);
    this.responses.delete(handle);
    if (early) return { response: Promise.resolve(early) };

    // the portal drops some requests without ever answering them, so don't
    // wait forever on a reply that isn't coming
    let timer: NodeJS.Timeout;
    const response = new Promise<[number, unknown]>((resolve) => {
      this.waiting.set(handle, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      if (!timeout) return;
      timer = setTimeout(() => {
        if (!this.waiting.has(handle)) return;
        this.waiting.delete(handle);
        // treated the same as the portal going away
        resolve([LOST, undefined]);
      }, REQUEST_TIMEOUT);
    });
    // checked by whoever awaits it, this just stops an unhandled warning
    response.catch(() => {});

    return { response };
  }
}
