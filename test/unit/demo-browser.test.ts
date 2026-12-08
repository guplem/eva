/**
 * Tests for the parts that the capture scripts share (#1335).
 * The file has no `src/` twin: it tests `scripts/demo-browser.ts`, which only the capture scripts run.
 */
import { describe, expect, test } from "bun:test";
import { captureTargets, pickScenes, type Scene } from "../../scripts/demo-browser.ts";

const chatImage: Scene<undefined> = { name: "chat-image-full", show: () => Promise.resolve() };
const menu: Scene<undefined> = { name: "menu", show: () => Promise.resolve() };
const scenes: readonly Scene<undefined>[] = [chatImage, menu];

describe("pickScenes", () => {
  test("gives every scene when no name is asked for", () => {
    expect(pickScenes(scenes, [])).toEqual([chatImage, menu]);
  });

  test("gives the named scenes in the asked order", () => {
    expect(pickScenes(scenes, ["menu", "chat-image-full"]).map((scene) => scene.name)).toEqual([
      "menu",
      "chat-image-full",
    ]);
  });

  test("refuses an unknown name and lists the known names, so no capture goes missing silently", () => {
    expect(() => pickScenes(scenes, ["chat-image"])).toThrow(
      "Unknown scene: chat-image. Known scenes: chat-image-full, menu.",
    );
  });

  test("accepts an extra known name that is not a scene, such as the faces of the design guide", () => {
    expect(pickScenes(scenes, ["expressions"], ["expressions"])).toEqual([]);
  });
});

describe("captureTargets", () => {
  test("reads a word that starts with # as an address, and any other word as a scene", () => {
    expect(captureTargets(["#/settings", "chat-image-full"], scenes)).toEqual([
      { kind: "address", address: "#/settings", name: "settings" },
      { kind: "scene", scene: chatImage, name: "chat-image-full" },
    ]);
  });

  test("captures the chat list when nothing is asked for", () => {
    expect(captureTargets([], scenes)).toEqual([{ kind: "address", address: "#/chats", name: "chats" }]);
  });

  test("names an address capture as before: the hash without #/, with each other sign as -", () => {
    expect(captureTargets(["#/settings/setup/engine", "#"], scenes).map((target) => target.name)).toEqual([
      "settings-setup-engine",
      "home",
    ]);
  });

  test("refuses an unknown scene before any capture starts", () => {
    expect(() => captureTargets(["#/chats", "no-such-scene"], scenes)).toThrow("Unknown scene: no-such-scene.");
  });
});
