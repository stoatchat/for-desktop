import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import type { VoiceKeyEvent } from "../types.ts";
import { type DBusBus, PortalBackend } from "./portal.ts";

const PORTAL = "org.freedesktop.portal.Desktop";
const SHORTCUTS = "org.freedesktop.portal.GlobalShortcuts";
const REQUEST = "/org/freedesktop/portal/desktop/request/1_1/";

type Message = { member: string; body?: unknown[] };
type Option = [string, [string, string]];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// setImmediate so it still works with setTimeout mocked
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Wait a few ticks for something to happen */
async function waitFor(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) await tick();
  assert.ok(check(), "timed out waiting");
}

/** Fail instead of hanging forever */
function withTimeout<T>(promise: Promise<T>) {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("timed out")), 1000),
    ),
  ]);
}

/** A pretend portal that holds its answers until the test lets them go */
function fakePortal({ holdCreate = false, hangClose = false } = {}) {
  let onMessage: (msg: object) => void = () => {};
  const signal = (msg: object) => onMessage({ type: 4, ...msg });
  const option = (opts: unknown, key: string) =>
    (opts as Option[]).find(([k]) => k === key)?.[1]?.[1];
  const response = (path: string, results: unknown[]) =>
    signal({
      path,
      interface: "org.freedesktop.portal.Request",
      member: "Response",
      body: [0, results],
    });

  const fake = {
    calls: [] as string[],
    sessions: [] as string[],
    create: [] as (() => void)[],
    bind: [] as (() => void)[],
    /** the portal went away, e.g. it restarted */
    restart: () =>
      signal({
        path: "/org/freedesktop/DBus",
        interface: "org.freedesktop.DBus",
        member: "NameOwnerChanged",
        body: [PORTAL, ":1.9", ""],
      }),
    /** the portal started up for the first time */
    startUp: () =>
      signal({
        path: "/org/freedesktop/DBus",
        interface: "org.freedesktop.DBus",
        member: "NameOwnerChanged",
        body: [PORTAL, "", ":1.9"],
      }),
    press: (id: string, down: boolean) =>
      signal({
        path: "/org/freedesktop/portal/desktop",
        interface: SHORTCUTS,
        member: down ? "Activated" : "Deactivated",
        body: [fake.sessions.at(-1), id, 0, []],
      }),
    /** the desktop says the keys changed, e.g. after binding them */
    changed: () =>
      signal({
        path: "/org/freedesktop/portal/desktop",
        interface: SHORTCUTS,
        member: "ShortcutsChanged",
        body: [
          fake.sessions.at(-1),
          [["voice_push_to_talk.f9", [["trigger_description", ["s", ["F9"]]]]]],
        ],
      }),
    bus: {
      invoke(msg: Message, callback: (err: null, ...res: unknown[]) => void) {
        fake.calls.push(msg.member);
        const body = msg.body ?? [];

        if (msg.member === "CreateSession") {
          const handle = REQUEST + option(body[0], "handle_token");
          const session =
            "/org/freedesktop/portal/desktop/session/1_1/" +
            option(body[0], "session_handle_token");
          callback(null, handle);
          const answer = () => {
            fake.sessions.push(session);
            response(handle, [["session_handle", [[], [session]]]]);
          };
          if (holdCreate) fake.create.push(answer);
          else setTimeout(answer, 0);
          return;
        }

        if (msg.member === "BindShortcuts") {
          const handle = REQUEST + option(body[3], "handle_token");
          const ids = (body[1] as [string][]).map(([id]) => id);
          callback(null, handle);
          fake.bind.push(() =>
            response(handle, [
              [
                "shortcuts",
                [
                  [],
                  [
                    ids.map((id) => [
                      id,
                      [["trigger_description", [[], ["F9"]]]],
                    ]),
                  ],
                ],
              ],
            ]),
          );
          return;
        }

        // a stuck portal never answers
        if (hangClose && msg.member === "Close") return;
        callback(null);
      },
      addMatch() {},
      connection: {
        on(event: string, callback: (msg: object) => void) {
          if (event === "message") onMessage = callback;
        },
        end() {},
      },
    } as unknown as DBusBus,
  };
  return fake;
}

const binds = { voice_push_to_talk: ["F9"] };

describe("PortalBackend", () => {
  it("gives a repeat start the real approval while the dialog is open", async () => {
    const fake = fakePortal();
    const portal = new PortalBackend(
      () => {},
      () => {},
      async () => fake.bus,
    );

    await withTimeout(portal.start(binds));
    const first = portal.approval();
    await withTimeout(portal.start(binds));
    const second = portal.approval();
    fake.bind[0]();

    assert.deepEqual(await withTimeout(first), ["voice_push_to_talk"]);
    assert.deepEqual(await withTimeout(second), ["voice_push_to_talk"]);
  });

  it("doesn't get stuck if the portal restarts while setting up", async () => {
    const fake = fakePortal({ holdCreate: true });
    let lost = 0;
    const portal = new PortalBackend(
      () => {},
      () => lost++,
      async () => fake.bus,
    );

    const start = portal.start(binds);
    await waitFor(() => fake.create.length === 1);
    fake.restart();

    await assert.rejects(withTimeout(start), /CreateSession failed/);
    // the queue moved on, so stopping (and quitting) still works
    await withTimeout(portal.stop());
    assert.equal(lost, 1);
  });

  it("doesn't count the portal starting up as losing it", async () => {
    const fake = fakePortal({ holdCreate: true });
    let lost = 0;
    const portal = new PortalBackend(
      () => {},
      () => lost++,
      async () => fake.bus,
    );

    const start = portal.start(binds);
    await waitFor(() => fake.create.length === 1);
    fake.startUp();
    fake.create[0]();
    await waitFor(() => fake.bind.length === 1);
    await withTimeout(start);
    fake.bind[0]();

    assert.deepEqual(await withTimeout(portal.approval()), [
      "voice_push_to_talk",
    ]);
    assert.equal(lost, 0);
  });

  it("lets go of held keys and asks to rebuild after a restart", async () => {
    const fake = fakePortal();
    const events: VoiceKeyEvent[] = [];
    let lost = 0;
    const portal = new PortalBackend(
      (event) => events.push(event),
      () => lost++,
      async () => fake.bus,
    );

    const start = portal.start(binds);
    await waitFor(() => fake.bind.length === 1);
    fake.bind[0]();
    await withTimeout(start);

    fake.press("voice_push_to_talk.f9", true);
    fake.restart();

    assert.deepEqual(events, [
      { action: "voice_push_to_talk", pressed: true },
      { action: "voice_push_to_talk", pressed: false },
    ]);
    assert.equal(lost, 1);
  });

  it("ignores the desktop saying the keys changed", async () => {
    const fake = fakePortal();
    const events: VoiceKeyEvent[] = [];
    const portal = new PortalBackend(
      (event) => events.push(event),
      () => {},
      async () => fake.bus,
    );

    const start = portal.start(binds);
    await waitFor(() => fake.bind.length === 1);
    fake.bind[0]();
    await withTimeout(start);

    fake.changed();
    fake.press("voice_push_to_talk.f9", true);

    assert.deepEqual(events, [{ action: "voice_push_to_talk", pressed: true }]);
  });

  it("lets go once GNOME stops repeating, even without Deactivated", async () => {
    const fake = fakePortal();
    const events: VoiceKeyEvent[] = [];
    const portal = new PortalBackend(
      (event) => events.push(event),
      () => {},
      async () => fake.bus,
    );

    const start = portal.start(binds);
    await waitFor(() => fake.bind.length === 1);
    fake.bind[0]();
    await withTimeout(start);

    // held with key repeat, then Shift let go first so no Deactivated
    for (let i = 0; i < 4; i++) {
      fake.press("voice_push_to_talk.f9", true);
      await sleep(30);
    }
    assert.equal(events.length, 1);
    await sleep(500);

    assert.deepEqual(events, [
      { action: "voice_push_to_talk", pressed: true },
      { action: "voice_push_to_talk", pressed: false },
    ]);
  });

  it("keeps holding on desktops that don't repeat", async () => {
    const fake = fakePortal();
    const events: VoiceKeyEvent[] = [];
    const portal = new PortalBackend(
      (event) => events.push(event),
      () => {},
      async () => fake.bus,
    );

    const start = portal.start(binds);
    await waitFor(() => fake.bind.length === 1);
    fake.bind[0]();
    await withTimeout(start);

    fake.press("voice_push_to_talk.f9", true);
    await sleep(600);
    assert.deepEqual(events, [{ action: "voice_push_to_talk", pressed: true }]);

    fake.press("voice_push_to_talk.f9", false);
    assert.equal(events.length, 2);
  });

  it("doesn't wait on the user's answer to start", async () => {
    const fake = fakePortal();
    const portal = new PortalBackend(
      () => {},
      () => {},
      async () => fake.bus,
    );

    // nobody has answered the dialog yet
    assert.deepEqual(await withTimeout(portal.start(binds)), []);
    assert.equal(fake.bind.length, 1);
  });

  it("keeps one session when started twice with the same binds", async () => {
    const fake = fakePortal();
    const portal = new PortalBackend(
      () => {},
      () => {},
      async () => fake.bus,
    );

    await withTimeout(portal.start(binds));
    fake.bind[0]();
    await withTimeout(portal.start(binds));

    assert.equal(fake.calls.filter((c) => c === "CreateSession").length, 1);
    assert.equal(fake.bind.length, 1);
  });

  it("gives the user as long as they need to answer the dialog", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      // the fake answers CreateSession with a timer, so do it by hand
      const fake = fakePortal({ holdCreate: true });
      const portal = new PortalBackend(
        () => {},
        () => {},
        async () => fake.bus,
      );

      const start = portal.start(binds);
      await waitFor(() => fake.create.length === 1);
      fake.create[0]();
      await start;
      // a minute later they finally pick a key
      mock.timers.tick(60_000);
      fake.bind[0]();

      assert.deepEqual(await portal.approval(), ["voice_push_to_talk"]);
    } finally {
      mock.timers.reset();
    }
  });

  it("doesn't let go early with slow key repeat", async () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      // the fake answers CreateSession with a timer, so do it by hand
      const fake = fakePortal({ holdCreate: true });
      const events: VoiceKeyEvent[] = [];
      const portal = new PortalBackend(
        (event) => events.push(event),
        () => {},
        async () => fake.bus,
      );

      const start = portal.start(binds);
      await waitFor(() => fake.create.length === 1);
      fake.create[0]();
      await start;
      fake.bind[0]();

      // repeat set to 500ms, held for a few repeats
      for (let i = 0; i < 4; i++) {
        fake.press("voice_push_to_talk.f9", true);
        mock.timers.tick(500);
      }
      assert.deepEqual(events, [
        { action: "voice_push_to_talk", pressed: true },
      ]);

      // the repeats stop, so it lets go
      mock.timers.tick(2000);
      assert.equal(events.length, 2);
    } finally {
      mock.timers.reset();
    }
  });

  it("lets go of a quick first tap using the desktop's repeat timings", async () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const fake = fakePortal({ holdCreate: true });
      const events: VoiceKeyEvent[] = [];
      const portal = new PortalBackend(
        (event) => events.push(event),
        () => {},
        async () => fake.bus,
        async () => ({ delay: 500, interval: 30 }),
      );

      const start = portal.start(binds);
      await waitFor(() => fake.create.length === 1);
      fake.create[0]();
      await start;
      fake.bind[0]();

      // tapped and let go of Shift first, so no Deactivated comes
      fake.press("voice_push_to_talk.f9", true);
      mock.timers.tick(400);
      assert.equal(events.length, 1);
      mock.timers.tick(600);
      assert.deepEqual(events.at(-1), {
        action: "voice_push_to_talk",
        pressed: false,
      });
    } finally {
      mock.timers.reset();
    }
  });

  it("doesn't get stuck on a portal that never answers", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const fake = fakePortal({ holdCreate: true, hangClose: true });
      const portal = new PortalBackend(
        () => {},
        () => {},
        async () => fake.bus,
      );

      const start = portal.start(binds);
      await waitFor(() => fake.create.length === 1);
      fake.create[0]();
      await start;

      let stopped = false;
      void portal.stop().then(() => (stopped = true));
      await waitFor(() => fake.calls.includes("Close"));
      mock.timers.tick(5000);
      await waitFor(() => stopped);

      // and the next start isn't stuck behind it
      const again = portal.start(binds);
      await waitFor(() => fake.create.length === 2);
      fake.create[1]();
      await again;
    } finally {
      mock.timers.reset();
    }
  });
});
