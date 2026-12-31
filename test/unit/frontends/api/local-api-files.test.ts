import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { api, call, eva, headers, json, useLocalApiFixture } from "../../../support/local-api-fixture.ts";

useLocalApiFixture();
describe("web routes", () => {
  test("the service worker loads before the login, from the root", async () => {
    const response = await fetch(`${api.url}/sw.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("javascript");
    expect(await response.text()).toContain('addEventListener("push"');
  });

  test("the icons of the app shortcuts load before the login (#1304)", async () => {
    for (const name of ["chat", "files", "projects", "cases"]) {
      const response = await fetch(`${api.url}/shortcut-${name}.png`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
    }
  });

  test("a share that no service worker took opens Eva, before the login (#1300)", async () => {
    const response = await fetch(`${api.url}/share`, { method: "POST", body: new FormData(), redirect: "manual" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
  });

  test("assistant rules: read with the built-in prompt, save by version, and restore the default after a backup", async () => {
    interface Rules {
      text: string;
      version: string;
      builtIn: string;
      defaultText: string;
    }
    const read = await json<Rules>(await call("/api/assistant-rules"));
    expect(read).toMatchObject({ text: "# You are Eva\n", builtIn: "Base." });
    expect(read.defaultText).toContain("## Behaviour");

    const saved = await json<Rules>(
      await call("/api/assistant-rules", { method: "PUT", body: { version: read.version, text: "# Mine\n" } }),
    );
    expect(saved.text).toBe("# Mine\n");
    const stale = await call("/api/assistant-rules", {
      method: "PUT",
      body: { version: read.version, text: "# Old\n" },
    });
    expect(stale.status).toBe(409);
    expect(await json(stale)).toMatchObject({ code: "rules_changed" });

    const restored = await json<{ text: string; backup: string | null }>(
      await call("/api/assistant-rules/restore", { method: "POST", body: { version: saved.version, backup: true } }),
    );
    expect(restored.text).toBe(read.defaultText);
    expect(restored.backup).toMatch(/^\.eva\/assistant\.backup-.+\.md$/);
    expect(readFileSync(join(eva.status().vaultPath ?? "", restored.backup ?? ""), "utf-8")).toBe("# Mine\n");

    expect((await call("/api/assistant-rules", { method: "PUT", body: { text: "# No version\n" } })).status).toBe(400);
    expect((await call("/api/assistant-rules/other", { method: "POST", body: {} })).status).toBe(404);
  });

  test("location: the web app sends a point, and the place falls back to the home of About me", async () => {
    interface Place {
      place: {
        latitude: number;
        longitude: number;
        accuracy: number | null;
        source: string;
        at: string | null;
      } | null;
    }
    expect((await json<Place>(await call("/api/location"))).place).toBeNull();
    const vaultPath = eva.status().vaultPath ?? "";
    mkdirSync(join(vaultPath, "Life"), { recursive: true });
    writeFileSync(
      join(vaultPath, "Life", "About me.md"),
      "---\nplaces:\n  home: { city: San Francisco, lat: 37.77, lon: -122.42 }\n---\n",
    );
    expect((await json<Place>(await call("/api/location"))).place).toEqual({
      latitude: 37.77,
      longitude: -122.42,
      accuracy: null,
      source: "home",
      at: null,
    });
    expect((await json<{ isHub: boolean }>(await call("/api/location"))).isHub).toBe(true);
    // The home place says nothing about where the person is now (#1232).
    expect((await json<{ nearHome: boolean | null }>(await call("/api/location"))).nearHome).toBeNull();
    const sent = await call("/api/location", {
      method: "POST",
      body: { latitude: 40.4, longitude: -3.7, accuracy: 30, takenAt: Date.parse("2026-10-14T10:29:00Z") },
    });
    expect(await json(sent)).toEqual({ saved: true });
    expect((await json<Place>(await call("/api/location"))).place).toMatchObject({
      latitude: 40.4,
      accuracy: 30,
      source: "web",
    });
    expect((await json<{ nearHome: boolean | null }>(await call("/api/location"))).nearHome).toBe(false);
    expect(
      (await call("/api/location", { method: "POST", body: { latitude: 100, longitude: 0, takenAt: 1 } })).status,
    ).toBe(400);
    // The names from before #689.
    expect((await call("/api/location", { method: "POST", body: { lat: 40.5, lon: -3.7, takenAt: 1 } })).status).toBe(
      400,
    );
    expect(
      (await call("/api/location", { method: "POST", body: { latitude: 0, longitude: 181, takenAt: 1 } })).status,
    ).toBe(400);
  });

  test("about me: the person's facts, and the facts that Eva still needs", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    mkdirSync(join(vaultPath, "Life"), { recursive: true });
    writeFileSync(
      join(vaultPath, "Life", "About me.md"),
      "---\nname: Alex\nbirthDate: 1990-05-14\n---\n\n# About Alex\n",
    );
    const facts = await json<{ installedOn: string | null }>(await call("/api/about-me"));
    expect(facts).toMatchObject({
      name: "Alex",
      birthDate: "1990-05-14",
      region: null,
      hemisphere: null,
      missing: ["region"],
    });
    // The day of the test vault's first commit.
    expect(facts.installedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("template parts: list their states, and keep the person's version of one", async () => {
    interface Parts {
      parts: { path: string; name: string; state: string; updatedAt: string | null; newText: string | null }[];
    }
    const vaultPath = eva.status().vaultPath ?? "";
    mkdirSync(join(vaultPath, ".eva", "settings", "text-actions"), { recursive: true });
    writeFileSync(join(vaultPath, ".eva", "settings", "text-actions", "Polish.md"), "My own action.\n");
    const listed = await json<Parts>(await call("/api/template-parts"));
    const polish = listed.parts.find((part) => part.name === "Polish");
    expect([polish?.path, polish?.state, polish?.updatedAt]).toEqual([
      ".eva/settings/text-actions/Polish.md",
      "differs",
      null,
    ]);
    expect(polish?.newText).toContain("Polish this text before I send it.");
    const kept = await json<Parts>(
      await call("/api/template-parts", {
        method: "POST",
        body: { path: ".eva/settings/text-actions/Polish.md", choice: "mine" },
      }),
    );
    expect(kept.parts.find((part) => part.name === "Polish")?.state).toBe("kept");
    const unknown = await call("/api/template-parts", {
      method: "POST",
      body: { path: ".eva/assistant.md", choice: "new" },
    });
    expect(unknown.status).toBe(404);
    expect((await call("/api/template-parts", { method: "POST", body: { path: "x", choice: "both" } })).status).toBe(
      400,
    );
    expect((await call("/api/template-parts", { method: "DELETE" })).status).toBe(404);
  });

  test("vault structure: the card's versions, and a refused upgrade step names its reason (#773)", async () => {
    const structure = await json<{ current: number; available: number; canUpgrade: boolean }>(
      await call("/api/vault/structure"),
    );
    expect(structure).toMatchObject({ current: 2, canUpgrade: true });
    expect(structure.available).toBeGreaterThan(2);
    const refused = await call("/api/vault/upgrade", { method: "POST", body: { action: "finish" } });
    expect(refused.status).toBe(409);
    expect(await json(refused)).toEqual({
      error: "No vault upgrade is open on this computer.",
      code: "vault_upgrade_refused",
    });
    expect((await call("/api/vault/upgrade", { method: "POST", body: { action: "later" } })).status).toBe(400);
  });

  test("vault places: the missing ones, and Create them (#1183)", async () => {
    expect(await json(await call("/api/vault/places"))).toEqual({
      missing: [{ key: "aboutMe", path: "Life/About me.md", movable: true }],
    });
    const created = await json<{ created: string[]; missing: unknown[] }>(
      await call("/api/vault/places", { method: "POST", body: {} }),
    );
    expect(created).toMatchObject({ created: ["Life/About me.md"], failed: [], missing: [] });
    expect(await json(await call("/api/vault/places"))).toEqual({ missing: [] });
  });

  test("files: the vault root lists, a text file shows, and a path out of the vault is not found (issue 253)", async () => {
    const root = await json<{ kind: string; entries: { name: string }[] }>(await call("/api/files"));
    expect(root.kind).toBe("folder");
    expect(root.entries.map((entry) => entry.name)).toEqual([".eva", "Projects", "AGENTS.md"]);
    const file = await call(`/api/files?path=${encodeURIComponent(".eva/assistant.md")}`);
    expect(await json(file)).toMatchObject({
      kind: "file",
      path: ".eva/assistant.md",
      size: 14,
      text: "# You are Eva\n",
      editable: true,
    });
    const outside = await call(`/api/files?path=${encodeURIComponent("../")}`);
    expect(outside.status).toBe(404);
    expect(await json<{ code: string }>(outside)).toMatchObject({ code: "file_not_found" });
    expect((await call("/api/files", { method: "POST", body: {} })).status).toBe(404);
  });

  test("files: the existing check answers only the paths that the Files page opens (#932)", async () => {
    const answer = await call("/api/files/existing", {
      method: "POST",
      body: { paths: [".eva/assistant.md", "Projects", "Burocracia", "../"] },
    });
    expect(await json(answer)).toEqual({ existing: [".eva/assistant.md", "Projects"] });
    expect((await call("/api/files/existing", { method: "POST", body: { paths: "Projects" } })).status).toBe(400);
  });

  test("files: the search finds a name, and the text only when the page asks for it", async () => {
    interface Found {
      matches: { path: string; name: string; kind: string; line?: { number: number } }[];
      complete: boolean;
    }
    const byName = await json<Found>(await call(`/api/files/search?query=${encodeURIComponent("assistant")}`));
    expect(byName).toEqual({
      matches: [{ path: ".eva/assistant.md", name: "assistant.md", kind: "file" }],
      complete: true,
    });
    const byText = await json<Found>(await call("/api/files/search?query=You%20are%20Eva"));
    expect(byText.matches).toEqual([]);
    const inside = await json<Found>(await call("/api/files/search?query=You%20are%20Eva&contents=true"));
    expect(inside.matches.map((match) => [match.path, match.line?.number])).toEqual([[".eva/assistant.md", 1]]);
  });

  test("files: the backlinks list the notes that link to a file (#992)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    mkdirSync(join(vaultPath, "Methods"), { recursive: true });
    writeFileSync(join(vaultPath, "Methods", "Plan.md"), "# Plan\nAsk [[assistant]] first.\n");
    const answer = await json(await call(`/api/files/backlinks?path=${encodeURIComponent(".eva/assistant.md")}`));
    expect(answer).toEqual({
      links: [{ path: "Methods/Plan.md", name: "Plan.md", line: { number: 2, text: "Ask [[assistant]] first." } }],
      complete: true,
    });
  });

  test("files: a file downloads as itself, a folder as a zip, and a secrets file does not", async () => {
    const file = await call(`/api/files/download?path=${encodeURIComponent(".eva/assistant.md")}`);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/octet-stream");
    expect(file.headers.get("content-disposition")).toBe(
      "attachment; filename=\"assistant.md\"; filename*=UTF-8''assistant.md",
    );
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await file.text()).toBe("# You are Eva\n");

    const folder = await call(`/api/files/download?path=${encodeURIComponent(".eva")}`);
    expect(folder.headers.get("content-type")).toBe("application/zip");
    expect(folder.headers.get("content-disposition")).toContain("filename*=UTF-8''.eva.zip");
    expect(new Uint8Array(await folder.arrayBuffer()).subarray(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 3, 4]));

    writeFileSync(join(eva.status().vaultPath ?? "", ".env"), "TOKEN=1\n");
    const secrets = await call(`/api/files/download?path=${encodeURIComponent(".env")}`);
    expect(secrets.status).toBe(409);
    expect(await json(secrets)).toMatchObject({ code: "file_not_downloadable" });
    const outside = await call(`/api/files/download?path=${encodeURIComponent("../")}`);
    expect(outside.status).toBe(404);
  });

  test("files: a raster image downloads with its image type, so a phone shows it in the chat (#1302)", async () => {
    const vault = eva.status().vaultPath ?? "";
    writeFileSync(join(vault, "photo.JPG"), "not really a photo");
    writeFileSync(join(vault, "drawing.svg"), "<svg/>");
    const photo = await call(`/api/files/download?path=${encodeURIComponent("photo.JPG")}`);
    expect(photo.headers.get("content-type")).toBe("image/jpeg");
    expect(photo.headers.get("content-disposition")).toContain("attachment;");
    expect(photo.headers.get("x-content-type-options")).toBe("nosniff");
    // An SVG can run scripts, so it stays plain bytes.
    const drawing = await call(`/api/files/download?path=${encodeURIComponent("drawing.svg")}`);
    expect(drawing.headers.get("content-type")).toBe("application/octet-stream");
  });

  test("files: a chat preview loads a small copy of an image, with the checks of a download (#1345)", async () => {
    const vault = eva.status().vaultPath ?? "";
    const icon = readFileSync(join(import.meta.dir, "../../../../src/frontends/web/icons/icon-512.png"));
    writeFileSync(join(vault, "photo.png"), await new Bun.Image(icon).resize(2000, 2000).png().bytes());
    const photo = await call(`/api/files/thumbnail?path=${encodeURIComponent("photo.png")}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get("content-type")).toBe("image/webp");
    expect(photo.headers.get("x-content-type-options")).toBe("nosniff");
    // A chat that opens again shows its previews from the browser cache, with no new download.
    expect(photo.headers.get("cache-control")).toBe("private, max-age=3600");
    const size = await new Bun.Image(new Uint8Array(await photo.arrayBuffer())).metadata();
    expect(size).toEqual({ width: 720, height: 720, format: "webp" });

    writeFileSync(join(vault, ".env"), "TOKEN=1\n");
    expect((await call(`/api/files/thumbnail?path=${encodeURIComponent(".env")}`)).status).toBe(409);
    expect((await call(`/api/files/thumbnail?path=${encodeURIComponent("../")}`)).status).toBe(404);
  });

  test("files: a browser reads a part of an audio or video file, so the person can move in it", async () => {
    const vault = eva.status().vaultPath ?? "";
    writeFileSync(join(vault, "talk.mp3"), "0123456789");
    const read = async (range?: string): Promise<[number, string | null, string]> => {
      const answer = await call("/vault/talk.mp3", range === undefined ? {} : { headers: { ...headers(), range } });
      return [answer.status, answer.headers.get("content-range"), await answer.text()];
    };
    expect((await call("/vault/talk.mp3")).headers.get("accept-ranges")).toBe("bytes");
    expect(await read()).toEqual([200, null, "0123456789"]);
    expect(await read("bytes=0-")).toEqual([206, "bytes 0-9/10", "0123456789"]);
    expect(await read("bytes=2-4")).toEqual([206, "bytes 2-4/10", "234"]);
    expect(await read("bytes=8-99")).toEqual([206, "bytes 8-9/10", "89"]);
    expect(await read("bytes=-3")).toEqual([206, "bytes 7-9/10", "789"]);
    expect(await read("bytes=10-")).toEqual([416, "bytes */10", ""]);
    expect(await read("bytes=-0")).toEqual([416, "bytes */10", ""]);
    // A form that Eva does not serve in parts gives the whole file, as the standard allows.
    for (const other of ["bytes=0-1,4-5", "bytes=4-2", "bytes=-", "lines=1-2"])
      expect(await read(other)).toEqual([200, null, "0123456789"]);
    // A text never comes in parts.
    writeFileSync(join(vault, "talk.md"), "0123456789");
    expect((await call("/vault/talk.md", { headers: { ...headers(), range: "bytes=2-4" } })).status).toBe(200);
  });

  test("files: a vault address shows a file as the browser renders it, and an HTML page has no origin (#1371)", async () => {
    const vault = eva.status().vaultPath ?? "";
    mkdirSync(join(vault, ".eva", "pages"), { recursive: true });
    writeFileSync(join(vault, ".eva", "pages", "Café plan.html"), "<!doctype html><p>Plan</p>");
    const page = await call(`/vault/.eva/pages/${encodeURIComponent("Café plan.html")}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("content-disposition")).toStartWith("inline;");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("cache-control")).toBe("no-store");
    // The address is Eva's own origin: without the sandbox, a script of the vault could act as the person.
    const policy = page.headers.get("content-security-policy") ?? "";
    expect(policy).toStartWith("sandbox allow-scripts;");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).not.toContain("allow-same-origin");
    expect(await page.text()).toBe("<!doctype html><p>Plan</p>");

    writeFileSync(join(vault, "drawing.svg"), "<svg/>");
    const drawing = await call("/vault/drawing.svg");
    expect(drawing.headers.get("content-type")).toBe("image/svg+xml");
    expect(drawing.headers.get("content-security-policy")).toStartWith("sandbox allow-scripts;");

    const note = await call("/vault/.eva/assistant.md");
    expect(note.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await note.text()).toBe("# You are Eva\n");

    // A PDF viewer does not open in a sandbox, and a passive file runs no script.
    writeFileSync(join(vault, "letter.pdf"), "%PDF-1.4");
    const letter = await call("/vault/letter.pdf");
    expect(letter.headers.get("content-type")).toBe("application/pdf");
    expect(letter.headers.get("content-security-policy")).toBeNull();

    writeFileSync(join(vault, "data.bin"), new Uint8Array([0, 1, 2]));
    const binary = await call("/vault/data.bin");
    expect(binary.headers.get("content-type")).toBe("application/octet-stream");
    expect(binary.headers.get("content-disposition")).toStartWith("attachment;");

    writeFileSync(join(vault, ".env"), "TOKEN=1\n");
    expect((await call("/vault/.env")).status).toBe(409);
    expect((await call("/vault/.eva")).status).toBe(404);
    expect((await call("/vault/%2E%2E/outside.md")).status).toBe(404);
    // A browser with no login, such as after a tap on the link in another app, opens the file on the Files page, behind the login.
    const loggedOut = await fetch(`${api.url}/vault/.eva/Caf%C3%A9%20plan.html`, { redirect: "manual" });
    expect(loggedOut.status).toBe(303);
    expect(loggedOut.headers.get("location")).toBe("/#/files/.eva/Caf%C3%A9%20plan.html");
  });

  test("files: a download name keeps its accents, an apostrophe and its brackets", async () => {
    writeFileSync(join(eva.status().vaultPath ?? "", "Café 'plan' (1).md"), "# Plan\n");
    const file = await call(`/api/files/download?path=${encodeURIComponent("Café 'plan' (1).md")}`);
    expect(file.headers.get("content-disposition")).toBe(
      "attachment; filename=\"Caf_ 'plan' (1).md\"; filename*=UTF-8''Caf%C3%A9%20%27plan%27%20%281%29.md",
    );
  });

  // Windows allows no quote in a file name.
  test.skipIf(process.platform === "win32")("files: a quote in a download name cannot break the header", async () => {
    writeFileSync(join(eva.status().vaultPath ?? "", 'Café "plan".md'), "# Plan\n");
    const file = await call(`/api/files/download?path=${encodeURIComponent('Café "plan".md')}`);
    expect(file.headers.get("content-disposition")).toBe(
      "attachment; filename=\"Caf_ _plan_.md\"; filename*=UTF-8''Caf%C3%A9%20%22plan%22.md",
    );
  });

  test("files: a save writes the text, and a save of an old version answers file_changed (issue 308)", async () => {
    const path = ".eva/assistant.md";
    const { version } = await json<{ version: string }>(await call(`/api/files?path=${encodeURIComponent(path)}`));
    const saved = await call("/api/files", { method: "PUT", body: { path, version, text: "# You are Eva too\n" } });
    expect(await json(saved)).toMatchObject({ kind: "file", text: "# You are Eva too\n" });
    expect(readFileSync(join(eva.status().vaultPath ?? "", path), "utf-8")).toBe("# You are Eva too\n");

    const stale = await call("/api/files", { method: "PUT", body: { path, version, text: "# Lost\n" } });
    expect(stale.status).toBe(409);
    expect(await json(stale)).toMatchObject({ code: "file_changed" });
    expect((await call("/api/files", { method: "PUT", body: { path, text: "# No version\n" } })).status).toBe(400);
  });

  test("files: a favorite is added, listed and removed, and a missing path is not found (issue 349)", async () => {
    expect(await json(await call("/api/files/favorites"))).toEqual([]);
    const added = await call("/api/files/favorites", { method: "PUT", body: { path: "Projects", favorite: true } });
    expect(await json(added)).toEqual([{ path: "Projects", name: "Projects", kind: "folder" }]);
    expect(await json(await call("/api/files/favorites"))).toEqual([
      { path: "Projects", name: "Projects", kind: "folder" },
    ]);
    const stored = readFileSync(join(eva.status().vaultPath ?? "", ".eva/favorites.json"), "utf-8");
    expect(JSON.parse(stored)).toEqual({ version: 1, paths: ["Projects"] });

    const removed = await call("/api/files/favorites", { method: "PUT", body: { path: "Projects", favorite: false } });
    expect(await json(removed)).toEqual([]);
    const missing = await call("/api/files/favorites", { method: "PUT", body: { path: "Nothing", favorite: true } });
    expect(missing.status).toBe(404);
    expect((await call("/api/files/favorites", { method: "PUT", body: { path: "Projects" } })).status).toBe(400);
  });

  test("files: a favorite follows its folder when the person renames the folder (issues 343 and 349)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    mkdirSync(join(vaultPath, "Notes"));
    writeFileSync(join(vaultPath, "Notes", "list.md"), "# Shopping\n");
    try {
      await call("/api/files/favorites", { method: "PUT", body: { path: "Notes/list.md", favorite: true } });
      await call("/api/files/rename", { method: "POST", body: { path: "Notes", name: "Ideas" } });
      expect(await json(await call("/api/files/favorites"))).toEqual([
        { path: "Ideas/list.md", name: "list.md", kind: "file" },
      ]);
      await call("/api/files/favorites", { method: "PUT", body: { path: "Ideas/list.md", favorite: false } });
    } finally {
      rmSync(join(vaultPath, "Notes"), { recursive: true, force: true });
      rmSync(join(vaultPath, "Ideas"), { recursive: true, force: true });
    }
  });

  test("files: a rename answers the new path, and a taken name answers file_not_writable (issue 343)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    const renamed = await call("/api/files/rename", { method: "POST", body: { path: "AGENTS.md", name: "README.md" } });
    expect(await json(renamed)).toEqual({ path: "README.md" });
    expect(existsSync(join(vaultPath, "README.md"))).toBe(true);
    expect(existsSync(join(vaultPath, "AGENTS.md"))).toBe(false);

    const taken = await call("/api/files/rename", { method: "POST", body: { path: "README.md", name: ".eva" } });
    expect(taken.status).toBe(409);
    expect(await json(taken)).toMatchObject({ code: "file_not_writable" });
    const missing = await call("/api/files/rename", { method: "POST", body: { path: "gone.md", name: "here.md" } });
    expect(missing.status).toBe(404);
    expect((await call("/api/files/rename", { method: "POST", body: { path: "README.md" } })).status).toBe(400);
  });

  test("files: New file, Duplicate and Delete answer their paths, and a delete drops its favorite (#1117)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    try {
      const made = await call("/api/files/new", {
        method: "POST",
        body: { folder: "", name: "Drafts", kind: "folder" },
      });
      expect(made.status).toBe(201);
      expect(await json(made)).toEqual({ path: "Drafts" });
      const file = await call("/api/files/new", {
        method: "POST",
        body: { folder: "Drafts", name: "idea.md", kind: "file" },
      });
      expect(await json(file)).toEqual({ path: "Drafts/idea.md" });
      expect(readFileSync(join(vaultPath, "Drafts", "idea.md"), "utf-8")).toBe("");
      const copy = await call("/api/files/duplicate", { method: "POST", body: { path: "Drafts/idea.md" } });
      expect(await json(copy)).toEqual({ path: "Drafts/idea copy.md" });
      const taken = await call("/api/files/new", {
        method: "POST",
        body: { folder: "", name: "Drafts", kind: "file" },
      });
      expect(taken.status).toBe(409);
      expect(await json(taken)).toMatchObject({ code: "file_not_writable" });
      expect(
        (await call("/api/files/new", { method: "POST", body: { folder: "", name: "x", kind: "link" } })).status,
      ).toBe(400);

      await call("/api/files/favorites", { method: "PUT", body: { path: "Drafts/idea.md", favorite: true } });
      expect(await json(await call("/api/files/delete", { method: "POST", body: { path: "Drafts" } }))).toEqual({
        path: "Drafts",
      });
      expect(existsSync(join(vaultPath, "Drafts"))).toBe(false);
      expect(await json(await call("/api/files/favorites"))).toEqual([]);
      expect((await call("/api/files/delete", { method: "POST", body: { path: "Drafts" } })).status).toBe(404);
      const layout = await call("/api/files/delete", { method: "POST", body: { path: ".eva" } });
      expect(layout.status).toBe(409);
      expect(await json(layout)).toMatchObject({ code: "file_not_writable" });
      expect((await call("/api/files/duplicate", { method: "POST", body: { path: ".eva" } })).status).toBe(409);
    } finally {
      rmSync(join(vaultPath, "Drafts"), { recursive: true, force: true });
    }
  });

  test("life: lists a kind, reads one entity, and redacts each text (#911)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    const leaked = `ghp_${"a".repeat(36)}`;
    const folder = join(vaultPath, "Life", "Cases", "2026-05-15-phone-repair");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "Case.md"),
      `---\nsummary: Key ${leaked}\nsteps:\n  - { step: "Send ${leaked}" }\n---\n# Phone repair\n\nBody ${leaked}.\n`,
    );
    writeFileSync(join(folder, "photo.jpg"), "jpg");
    const list = await json<{ id: string; summary: string; fields: unknown }[]>(await call("/api/life/cases"));
    expect(list).toMatchObject([
      { id: "2026-05-15-phone-repair", summary: "Key [redacted]", fields: { steps: [{ step: "Send [redacted]" }] } },
    ]);
    const one = await call(`/api/life/cases/${encodeURIComponent("2026-05-15-phone-repair")}`);
    expect(one.status).toBe(200);
    const detail = await json<{ body: string; files: { name: string }[] }>(one);
    expect(detail.body).toBe("# Phone repair\n\nBody [redacted].\n");
    expect(detail.files.map((file) => file.name)).toEqual(["photo.jpg"]);
    expect(await json(await call("/api/life/pets"))).toEqual([]);
  });

  test("life: a page from before #940 asks for objects, and gets each item under that old kind", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    const folder = join(vaultPath, "Life", "Inventory", "Car - Example Model - 1234ABC");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "Item.md"), "---\nkind: thing\n---\n");
    expect(await json(await call("/api/life/objects"))).toMatchObject([
      { kind: "objects", id: "Car - Example Model - 1234ABC" },
    ]);
    expect(
      await json(await call(`/api/life/objects/${encodeURIComponent("Car - Example Model - 1234ABC")}`)),
    ).toMatchObject({
      kind: "objects",
    });
    expect(await json(await call("/api/life/inventory"))).toMatchObject([{ kind: "inventory" }]);
  });
  test("life: an unknown kind or entity, or an id out of its folder, is not found", async () => {
    expect((await call("/api/life/health")).status).toBe(404);
    // The kind was objects before #940. An old page in a browser still gets its list.
    expect((await call("/api/life/objects")).status).toBe(200);
    expect((await call("/api/life/cases/2026-01-01-gone")).status).toBe(404);
    expect((await call(`/api/life/cases/${encodeURIComponent("../People")}`)).status).toBe(404);
    expect((await call(`/api/life/cases/${encodeURIComponent("a/b")}`)).status).toBe(404);
    expect((await call("/api/life/cases/a/b")).status).toBe(404);
    expect((await call("/api/life/cases", { method: "POST", body: {} })).status).toBe(404);
  });

  test("files: a file from the chat lands in .eva/scratch/received/ and answers its note (issue 409)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    const response = await fetch(`${api.url}/api/files/received?name=${encodeURIComponent("my photo.jpg")}`, {
      method: "POST",
      headers: headers({ "content-type": "image/jpeg" }),
      body: new Uint8Array([7, 8, 9]),
    });
    expect(response.status).toBe(201);
    const saved = await json<{ path: string; note: string }>(response);
    expect(saved.path).toMatch(/^\.eva\/scratch\/received\/my-photo-[0-9a-f]{12}\.jpg$/);
    expect(saved.note).toBe(`[The person sent a file, saved as ${saved.path}]`);
    expect([...readFileSync(join(vaultPath, saved.path))]).toEqual([7, 8, 9]);

    const tooLarge = await fetch(`${api.url}/api/files/received?name=big.bin`, {
      method: "POST",
      headers: headers({ "content-type": "application/octet-stream" }),
      body: new Uint8Array(26 * 1024 * 1024),
    });
    expect(tooLarge.status).toBe(413);
    expect(existsSync(join(vaultPath, ".eva", "scratch", "received", "big.bin"))).toBe(false);
  });

  test("a message sent again after its turn moved a file it names is a repeat, not a refusal (#945)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    mkdirSync(join(vaultPath, "Notes"), { recursive: true });
    writeFileSync(join(vaultPath, "Notes", "Moved.md"), "soon gone");
    // Only a chat in a clone checks the files that a message names.
    const cloneFolder = join(vaultPath, "Projects", "2026-01-01-0000-example-app", "repos", "clone-1");
    mkdirSync(cloneFolder, { recursive: true });
    const chat = eva.sessions.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: cloneFolder,
      source: "web",
      projectId: "2026-01-01-0000-example-app",
      clone: "clone-1",
    });
    const body = { text: "Move @file:Notes/Moved.md", id: "page-moved" };
    expect((await call(`/api/sessions/${chat.id}/messages`, { method: "POST", body })).status).toBe(202);
    while (eva.sessions.get(chat.id).turns.length === 0) await Bun.sleep(10);
    rmSync(join(vaultPath, "Notes", "Moved.md"));
    const again = await call(`/api/sessions/${chat.id}/messages`, { method: "POST", body });
    expect(again.status).toBe(202);
    expect(await json(again)).toEqual({ accepted: true, repeat: true });
  });

  test("a chat in a clone: an attached file lands in the clone, and a gone mention stops the message (#706)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    const cloneFolder = join(vaultPath, "Projects", "2026-01-01-0000-example-app", "repos", "clone-0");
    mkdirSync(cloneFolder, { recursive: true });
    const chat = eva.sessions.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: cloneFolder,
      source: "web",
      projectId: "2026-01-01-0000-example-app",
      clone: "clone-0",
    });

    const response = await fetch(`${api.url}/api/files/received?name=photo.jpg&session=${chat.id}`, {
      method: "POST",
      headers: headers({ "content-type": "image/jpeg" }),
      body: new Uint8Array([1, 2, 3]),
    });
    expect(response.status).toBe(201);
    const saved = await json<{ path: string; note: string }>(response);
    // The path starts at the clone folder, so the note names no vault folder.
    expect(saved.path).toMatch(/^\.mentions\/photo-[0-9a-f]{12}\.jpg$/);
    expect(saved.note).toBe(`[The person sent a file, saved as ${saved.path}]`);
    expect([...readFileSync(join(cloneFolder, saved.path))]).toEqual([1, 2, 3]);

    const gone = await call(`/api/sessions/${chat.id}/messages`, {
      method: "POST",
      body: { text: "Read @file:Notes/Gone.md" },
    });
    expect(gone.status).toBe(404);
    expect(await json(gone)).toMatchObject({ code: "file_not_found" });
    writeFileSync(join(vaultPath, ".env.example-app"), "TOKEN=1");
    const secret = await call(`/api/sessions/${chat.id}/messages`, {
      method: "POST",
      body: { text: "Use @file:.env.example-app" },
    });
    expect(secret.status).toBe(409);
    expect(await json(secret)).toMatchObject({ code: "file_not_downloadable" });
    expect(eva.sessions.get(chat.id).turns).toEqual([]);
    expect(existsSync(join(cloneFolder, ".mentions", ".env.example-app"))).toBe(false);

    // A late upload from the tab of a closed chat must not land in a clone that another chat may own now.
    eva.sessions.close(chat.id);
    const late = await fetch(`${api.url}/api/files/received?name=late.jpg&session=${chat.id}`, {
      method: "POST",
      headers: headers({ "content-type": "image/jpeg" }),
      body: new Uint8Array([9]),
    });
    expect(late.status).toBe(409);
    expect(await json(late)).toMatchObject({ code: "session_closed" });
  });

  test("the setup card route of the old schedules is gone (#855)", async () => {
    expect((await call("/api/schedule-cards")).status).toBe(404);
  });
});
