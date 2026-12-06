import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type BackendEnv, pickBackend } from "./backend.ts";
import { KeyMatcher } from "./backends/matcher.ts";
import {
  actionOf,
  approvedActions,
  shortcutId,
  toPortalTrigger,
} from "./backends/portal.keys.ts";
import { toAccelerator } from "./backends/shortcuts.keys.ts";
import { hookable, UIOHOOK_TO_CODE } from "./backends/uiohook.keys.ts";
import { normaliseKey } from "./keys.ts";
import type { VoiceKeyEvent } from "./types.ts";

describe("uiohook keycodes", () => {
  it("maps to KeyboardEvent.code", () => {
    assert.equal(UIOHOOK_TO_CODE[0x0032], "KeyM");
    assert.equal(UIOHOOK_TO_CODE[0x0029], "Backquote");
    assert.equal(UIOHOOK_TO_CODE[0x001d], "ControlLeft");
    assert.equal(UIOHOOK_TO_CODE[0x0e1d], "ControlRight");
    assert.equal(UIOHOOK_TO_CODE[0x0e5b], "MetaLeft");
    assert.equal(UIOHOOK_TO_CODE[0xe048], "ArrowUp");
    assert.equal(UIOHOOK_TO_CODE[0x0e1c], "NumpadEnter");
    assert.equal(UIOHOOK_TO_CODE[0xee4f], "Numpad1");
    assert.equal(UIOHOOK_TO_CODE[0x0039], "Space");
    assert.equal(UIOHOOK_TO_CODE[0x006b], "F24");
  });

  it("covers every letter, digit and F key", () => {
    const codes = new Set(Object.values(UIOHOOK_TO_CODE));
    for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ")
      assert(codes.has(`Key${c}`), c);
    for (let i = 0; i <= 9; i++) assert(codes.has(`Digit${i}`), `Digit${i}`);
    for (let i = 1; i <= 24; i++) assert(codes.has(`F${i}`), `F${i}`);
  });
});

describe("normaliseKey", () => {
  it("passes codes through and guesses old event.key values", () => {
    assert.equal(normaliseKey("KeyM"), "KeyM");
    assert.equal(normaliseKey("m"), "KeyM");
    assert.equal(normaliseKey("M"), "KeyM");
    assert.equal(normaliseKey("`"), "Backquote");
    assert.equal(normaliseKey("5"), "Digit5");
    assert.equal(normaliseKey(" "), "Space");
    assert.equal(normaliseKey("Control"), "Control");
    assert.equal(normaliseKey("ArrowUp"), "ArrowUp");
  });
});

describe("toAccelerator", () => {
  it("builds globalShortcut accelerators", () => {
    assert.equal(toAccelerator(["Alt", "Shift", "KeyM"]), "Alt+Shift+M");
    assert.equal(
      toAccelerator(["ShiftLeft", "ControlRight", "KeyD"]),
      "Ctrl+Shift+D",
    );
    assert.equal(toAccelerator(["Meta", "Backquote"]), "Super+`");
    assert.equal(toAccelerator(["F13"]), "F13");
    assert.equal(toAccelerator(["Numpad5"]), "num5");
    assert.equal(toAccelerator(["Control", "Shift", "m"]), "Ctrl+Shift+M");
  });

  it("refuses binds globalShortcut can't do", () => {
    assert.equal(toAccelerator(["Control"]), undefined);
    assert.equal(toAccelerator(["KeyA", "KeyB"]), undefined);
    assert.equal(toAccelerator(["IntlRo"]), undefined);
  });
});

describe("toPortalTrigger", () => {
  it("builds XDG shortcut triggers", () => {
    assert.equal(toPortalTrigger(["Control", "Shift", "KeyM"]), "CTRL+SHIFT+m");
    assert.equal(toPortalTrigger(["Backquote"]), "grave");
    assert.equal(toPortalTrigger(["MetaLeft", "F1"]), "LOGO+F1");
    assert.equal(toPortalTrigger(["ControlRight"]), "Control_R");
    assert.equal(toPortalTrigger(["Control"]), "Control_L");
  });
});

describe("portal shortcut ids", () => {
  it("puts the key in the id so changing it counts as a new shortcut", () => {
    assert.equal(
      shortcutId("voice_toggle_mute", "CTRL+SHIFT+m"),
      "voice_toggle_mute.ctrl_shift_m",
    );
    assert.equal(
      shortcutId("voice_push_to_talk", "grave"),
      "voice_push_to_talk.grave",
    );
    assert.equal(shortcutId("voice_push_to_mute"), "voice_push_to_mute");
  });

  it("maps ids back to actions", () => {
    assert.equal(
      actionOf("voice_toggle_mute.ctrl_shift_m"),
      "voice_toggle_mute",
    );
    assert.equal(actionOf("voice_push_to_talk"), "voice_push_to_talk");
    assert.equal(actionOf("voice_toggle_muted"), undefined);
    assert.equal(actionOf("something_else"), undefined);
    assert.equal(actionOf([["voice_push_to_talk"]]), undefined);
  });
});

describe("hookable", () => {
  it("drops binds uiohook can never report", () => {
    assert.deepEqual(
      hookable({
        voice_push_to_talk: ["NonConvert"],
        voice_toggle_mute: ["Control", "KeyM"],
        voice_toggle_deafen: ["Shift", "d"],
      }),
      {
        voice_toggle_mute: ["Control", "KeyM"],
        voice_toggle_deafen: ["Shift", "d"],
      },
    );
  });
});

describe("approvedActions", () => {
  // a{sv} the way dbus-native hands it over: [key, [signature, [value]]]
  const reply = (shortcuts: [string, string | undefined][]) => [
    [
      "shortcuts",
      [
        [],
        [
          shortcuts.map(([id, desc]) => [
            id,
            desc === undefined ? [] : [["trigger_description", [[], [desc]]]],
          ]),
        ],
      ],
    ],
  ];

  it("lists the actions the desktop bound", () => {
    assert.deepEqual(
      approvedActions(
        reply([
          ["voice_push_to_talk.grave", "`"],
          ["voice_toggle_mute.shift_m", undefined],
        ]),
      ),
      ["voice_push_to_talk", "voice_toggle_mute"],
    );
  });

  it("skips ones left without a key and ids it doesn't know", () => {
    assert.deepEqual(
      approvedActions(
        reply([
          ["voice_toggle_deafen.shift_d", ""],
          ["something_else", "Ctrl+X"],
        ]),
      ),
      [],
    );
  });

  it("treats a cancelled dialog with no list as nothing bound", () => {
    assert.deepEqual(approvedActions(undefined), []);
    assert.deepEqual(approvedActions([]), []);
  });
});

function setup(bindings: Parameters<KeyMatcher["setBindings"]>[0]) {
  const events: VoiceKeyEvent[] = [];
  const matcher = new KeyMatcher((e) => events.push(e));
  matcher.setBindings(bindings);
  return { matcher, events };
}

describe("KeyMatcher", () => {
  it("holds push to talk while the key is down, ignoring repeats", () => {
    const { matcher, events } = setup({ voice_push_to_talk: ["Backquote"] });
    matcher.keyDown("Backquote");
    matcher.keyDown("Backquote");
    matcher.keyDown("KeyW");
    matcher.keyUp("KeyW");
    matcher.keyUp("Backquote");
    assert.deepEqual(events, [
      { action: "voice_push_to_talk", pressed: true },
      { action: "voice_push_to_talk", pressed: false },
    ]);
  });

  it("lets push to talk work with other modifiers held", () => {
    const { matcher, events } = setup({ voice_push_to_talk: ["KeyV"] });
    matcher.keyDown("ShiftLeft");
    matcher.keyDown("KeyV");
    assert.deepEqual(events, [{ action: "voice_push_to_talk", pressed: true }]);
  });

  it("matches generic modifiers on either side", () => {
    const { matcher, events } = setup({
      voice_toggle_mute: ["Control", "Shift", "KeyM"],
    });
    matcher.keyDown("ControlRight");
    matcher.keyDown("ShiftLeft");
    matcher.keyDown("KeyM");
    matcher.keyUp("ShiftLeft");
    assert.deepEqual(events, [
      { action: "voice_toggle_mute", pressed: true },
      { action: "voice_toggle_mute", pressed: false },
    ]);
  });

  it("keeps sided modifiers strict", () => {
    const { matcher, events } = setup({ voice_push_to_talk: ["ControlRight"] });
    matcher.keyDown("ControlLeft");
    assert.deepEqual(events, []);
    matcher.keyDown("ControlRight");
    assert.deepEqual(events, [{ action: "voice_push_to_talk", pressed: true }]);
  });

  it("doesn't fire toggles with extra modifiers held", () => {
    const { matcher, events } = setup({ voice_toggle_mute: ["Shift", "KeyM"] });
    matcher.keyDown("ControlLeft");
    matcher.keyDown("ShiftLeft");
    matcher.keyDown("KeyM");
    assert.deepEqual(events, []);
  });

  it("only fires when the last key of a combo goes down", () => {
    const { matcher, events } = setup({ voice_toggle_deafen: ["Alt", "KeyD"] });
    matcher.keyDown("KeyD");
    matcher.keyDown("AltLeft");
    assert.deepEqual(events, [
      { action: "voice_toggle_deafen", pressed: true },
    ]);
  });

  it("lets a longer toggle win over a hold key inside it", () => {
    const { matcher, events } = setup({
      voice_push_to_mute: ["KeyM"],
      voice_toggle_mute: ["Shift", "KeyM"],
    });
    matcher.keyDown("ShiftLeft");
    matcher.keyDown("KeyM");
    assert.deepEqual(events, [{ action: "voice_toggle_mute", pressed: true }]);
    matcher.keyUp("KeyM");
    matcher.keyUp("ShiftLeft");
    matcher.keyDown("KeyM");
    assert.deepEqual(events.at(-1), {
      action: "voice_push_to_mute",
      pressed: true,
    });
  });

  it("lets push to talk and push to mute share a key", () => {
    const { matcher, events } = setup({
      voice_push_to_talk: ["F13"],
      voice_push_to_mute: ["F13"],
    });
    matcher.keyDown("F13");
    assert.equal(events.filter((e) => e.pressed).length, 2);
  });

  it("releases held actions on reset and rebind", () => {
    const { matcher, events } = setup({ voice_push_to_talk: ["KeyV"] });
    matcher.keyDown("KeyV");
    matcher.reset();
    assert.deepEqual(events.at(-1), {
      action: "voice_push_to_talk",
      pressed: false,
    });

    matcher.keyDown("KeyV");
    matcher.setBindings({ voice_push_to_talk: ["KeyB"] });
    assert.deepEqual(events.at(-1), {
      action: "voice_push_to_talk",
      pressed: false,
    });
    assert.equal(events.length, 4);
  });

  it("accepts old event.key binds", () => {
    const { matcher, events } = setup({ voice_toggle_mute: ["Control", "m"] });
    matcher.keyDown("ControlLeft");
    matcher.keyDown("KeyM");
    assert.deepEqual(events, [{ action: "voice_toggle_mute", pressed: true }]);
  });
});

describe("pickBackend", () => {
  const env = (over: Partial<BackendEnv> = {}): BackendEnv => ({
    platform: "win32",
    isWayland: false,
    trusted: true,
    uiohookUsable: true,
    ...over,
  });
  const ptt = { voice_push_to_talk: ["KeyV"] };
  const toggles = { voice_toggle_mute: ["Alt", "Shift", "KeyM"] };

  it("is off with no binds", () => {
    assert.equal(pickBackend({}, env()), "off");
    assert.equal(pickBackend({ voice_push_to_talk: [] }, env()), "off");
  });

  it("uses uiohook on Windows and X11", () => {
    assert.equal(pickBackend(ptt, env()), "uiohook");
    assert.equal(pickBackend(toggles, env({ platform: "linux" })), "uiohook");
  });

  it("uses the portal for everything on Wayland", () => {
    const wl = env({ platform: "linux", isWayland: true });
    assert.equal(pickBackend(ptt, wl), "portal");
    assert.equal(pickBackend(toggles, wl), "portal");
  });

  it("doesn't ask for Accessibility on macOS just for toggles", () => {
    const mac = env({ platform: "darwin", trusted: false });
    assert.equal(pickBackend(toggles, mac), "shortcuts");
    assert.equal(pickBackend(ptt, mac), "uiohook");
    assert.equal(pickBackend(toggles, { ...mac, trusted: true }), "uiohook");
  });

  it("falls back to globalShortcut when uiohook is broken", () => {
    assert.equal(pickBackend(ptt, env({ uiohookUsable: false })), "shortcuts");
  });
});
