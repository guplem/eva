import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { startLocalApi } from "../../../../src/frontends/api/local-api.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  api,
  call,
  engine,
  eva,
  json,
  sandbox,
  setApi,
  setCloneDelayMs,
  setTurnScript,
  token,
  useLocalApiFixture,
} from "../../../support/local-api-fixture.ts";

useLocalApiFixture();
describe("web routes", () => {
  test("the page itself loads with no token, so the person can log in", async () => {
    const response = await fetch(`${api.url}/`, { headers: { host: new URL(api.url).host } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("<title>Eva</title>");
  });

  test("the web manifest and the icons load with no token, so the phone can add Eva to its home screen", async () => {
    const host = { host: new URL(api.url).host };
    const page = await (await fetch(`${api.url}/`, { headers: host })).text();
    const linkOf = (rel: string): string => new RegExp(`rel="${rel}"[^>]*href="([^"]+)"`).exec(page)?.[1] ?? "";
    const manifest = await fetch(new URL(linkOf("manifest"), api.url), { headers: host });
    expect(manifest.status).toBe(200);
    const body = JSON.parse(await manifest.text()) as { name: string; display: string; icons: { src: string }[] };
    expect(body).toMatchObject({ name: "Eva", display: "standalone", start_url: "/" });
    const iconPaths = [...body.icons.map((icon) => icon.src), linkOf("apple-touch-icon"), linkOf("icon")];
    for (const path of iconPaths) {
      const response = await fetch(new URL(path, api.url), { headers: host });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toStartWith("image/");
    }
  });

  test("login sets a strict, HTTP-only cookie for a valid token, and logout clears it", async () => {
    const refused = await call("/api/login", {
      method: "POST",
      body: { token: "wrong" },
      headers: { "content-type": "application/json" },
    });
    expect(refused.status).toBe(401);
    const accepted = await call("/api/login", {
      method: "POST",
      body: { token },
      headers: { "content-type": "application/json" },
    });
    expect(accepted.status).toBe(204);
    const cookie = accepted.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`eva_token=${token}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    const logout = await call("/api/logout", { method: "POST" });
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  test("a new chat can name its engine", async () => {
    const created = await json<{ engine: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant", engine: "pi" } }),
    );
    expect(created.engine).toBe("pi");
    expect((await call("/api/sessions", { method: "POST", body: { mode: "assistant", engine: "x" } })).status).toBe(
      400,
    );
  });

  test("project work: an unknown project is a 404, and a bad body a 400", async () => {
    expect((await call("/api/projects/missing/work", { method: "POST", body: { request: "x" } })).status).toBe(404);
    expect((await call("/api/projects/missing/work", { method: "POST", body: {} })).status).toBe(400);
  });

  test("a project's repository setup; an unknown project is a 404", async () => {
    expect(await json<unknown[]>(await call("/api/projects/2025-03-02-1015-example-app/setup"))).toEqual([]);
    expect((await call("/api/projects/missing/setup")).status).toBe(404);
  });

  test("the type of a project repository: a bad type, or a repository that the project does not list, is a 400", async () => {
    const address = "/api/projects/2025-03-02-1015-example-app/setup/type";
    const repository = "https://github.com/example-owner/example-app";
    expect((await call(address, { method: "PUT", body: { repository, type: "other" } })).status).toBe(400);
    expect((await call(address, { method: "PUT", body: { repository, type: "standard" } })).status).toBe(400);
    expect(
      (await call("/api/projects/missing/setup/type", { method: "PUT", body: { repository, type: "standard" } }))
        .status,
    ).toBe(404);
    const fix = "/api/projects/2025-03-02-1015-example-app/setup/fix";
    expect((await call(fix, { method: "POST", body: { repository } })).status).toBe(400);
    expect((await call(fix, { method: "POST", body: { repository, items: null } })).status).toBe(400);
  });

  test("a project's clones, and a new clone", async () => {
    expect(await json<unknown[]>(await call("/api/projects/2025-03-02-1015-example-app/clones"))).toEqual([]);
    const missing = await call("/api/projects/2025-03-02-1015-example-app/clones", { method: "POST", body: {} });
    expect(missing.status).toBe(404);
    const clonePath = join(eva.status().vaultPath ?? "", "Projects", "2025-03-02-1015-example-app", "repos", "clone-0");
    mkdirSync(clonePath, { recursive: true });
    const deleted = await call("/api/projects/2025-03-02-1015-example-app/clones/clone-0", { method: "DELETE" });
    expect(await json(deleted)).toEqual({ deletedChats: [] });
    expect(existsSync(clonePath)).toBe(false);
    const gone = await call("/api/projects/2025-03-02-1015-example-app/clones/clone-0", { method: "DELETE" });
    expect(gone.status).toBe(404);
  });

  test("a new clone may take longer than Bun's idle timeout (#1076)", async () => {
    // A large repository can outlast any idle timeout. A short one keeps the test fast.
    // Bun closes an idle request at its next 4 s tick, so 8 s leaves a margin on a slow runner.
    api.stop();
    setApi(
      startLocalApi({ eva, port: 0, token, extraHosts: [], allowedTailscaleIdentities: [], idleTimeoutSeconds: 1 }),
    );
    sandbox.write(
      join(sandbox.root, "vault"),
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    setCloneDelayMs(8_000);
    const created = await call("/api/projects/2025-03-02-1015-example-app/clones", { method: "POST" });
    expect(await json<{ name: string }>(created)).toMatchObject({ name: "clone-0" });
  }, 30_000);

  test("a clone fetches, pulls and pushes, and a model writes the message of an empty note", async () => {
    const path = "/api/projects/2025-03-02-1015-example-app";
    const vault = join(sandbox.root, "vault");
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const { name, path: clonePath } = await json<{ name: string; path: string }>(
      await call(`${path}/clones`, { method: "POST", body: {} }),
    );
    const other = sandbox.clone("other");
    sandbox.write(other, "remote.txt", "remote\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "remote work");
    sandbox.git(other, "push", "-q", "origin", "main");

    const fetched = await json<{ clones: { repositories: { behind: number }[] }[]; problems: string[] }>(
      await call(`${path}/clones/fetch`, { method: "POST", body: {} }),
    );
    expect(fetched).toMatchObject({ clones: [{ repositories: [{ behind: 1 }] }], problems: [] });
    const pulled = await json<{ clones: { repositories: { behind: number }[] }[]; problems: string[] }>(
      await call(`${path}/clones/pull`, { method: "POST", body: {} }),
    );
    expect(pulled).toMatchObject({ clones: [{ repositories: [{ behind: 0 }] }], problems: [] });

    sandbox.write(join(clonePath, "remote"), "README.md", "# Example\n");
    setTurnScript((request) => FakeEngine.answer(request, "```\nAdd the readme\n```"));
    const pushed = await call(`${path}/clones/${name}/repos/remote/push`, { method: "POST", body: { note: "  " } });
    expect(await json<{ message: string }>(pushed)).toEqual({ message: "Add the readme" });
    expect(engine.requests.at(-1)?.prompt).toContain("README.md");
    expect(sandbox.git(sandbox.remote, "log", "-1", "--format=%s", "main")).toBe("Add the readme");

    const nothing = await call(`${path}/clones/${name}/repos/remote/push`, { method: "POST", body: { note: "x" } });
    expect(nothing.status).toBe(409);
    expect((await call(`${path}/clones/${name}/repos/remote/pull`, { method: "POST", body: {} })).status).toBe(200);
    expect((await call(`${path}/clones/clone-9/repos/remote/pull`, { method: "POST", body: {} })).status).toBe(404);
    expect((await call(`${path}/clones/${name}/repos/missing/pull`, { method: "POST", body: {} })).status).toBe(404);
  });

  test("a second pull or push of a clone is refused while the first runs", async () => {
    const path = "/api/projects/2025-03-02-1015-example-app";
    sandbox.write(
      join(sandbox.root, "vault"),
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const { name, path: clonePath } = await json<{ name: string; path: string }>(
      await call(`${path}/clones`, { method: "POST", body: {} }),
    );
    sandbox.write(join(clonePath, "remote"), "README.md", "# Example\n");
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    setTurnScript(async function* (request) {
      await held;
      yield* FakeEngine.answer(request, "Add the readme");
    });
    const first = call(`${path}/clones/${name}/repos/remote/push`, { method: "POST", body: {} });
    while (engine.requests.length === 0) await Bun.sleep(10);
    const second = await call(`${path}/clones/${name}/repos/remote/pull`, { method: "POST", body: {} });
    expect(second.status).toBe(409);
    release();
    expect(await json<{ message: string }>(await first)).toEqual({ message: "Add the readme" });
  });

  test("a push of a clone with a conflict is refused before a model writes its message", async () => {
    const path = "/api/projects/2025-03-02-1015-example-app";
    sandbox.write(
      join(sandbox.root, "vault"),
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const { name, path: clonePath } = await json<{ name: string; path: string }>(
      await call(`${path}/clones`, { method: "POST", body: {} }),
    );
    const other = sandbox.clone("other");
    sandbox.write(other, "AGENTS.md", "# Remote\n");
    sandbox.git(other, "commit", "-q", "-am", "remote work");
    sandbox.git(other, "push", "-q", "origin", "main");
    const repository = join(clonePath, "remote");
    sandbox.write(repository, "AGENTS.md", "# Local\n");
    sandbox.git(repository, "commit", "-q", "-am", "local work");
    sandbox.git(repository, "fetch", "-q");
    expect(() => sandbox.git(repository, "merge", "-q", "origin/main")).toThrow();
    const asked = engine.requests.length;

    const pushed = await call(`${path}/clones/${name}/repos/remote/push`, { method: "POST", body: {} });
    expect(pushed.status).toBe(409);
    expect(engine.requests.length).toBe(asked);
  });

  test("a project's AGENTS.md: read it, save its details, save it whole", async () => {
    const path = "/api/projects/2025-03-02-1015-example-app";
    const read = await json<{ text: string; version: string }>(await call(`${path}/file`));
    expect(read.text).toBe("---\ncreated: 2025-03-02T10:15\nstatus: active\ntype: software\n---\n# Example app\n");

    const details = await call(`${path}/details`, {
      method: "PUT",
      body: { version: read.version, title: "Better app", status: null, tags: ["work"], repos: [] },
    });
    expect(details.status).toBe(200);
    const saved = await json<{ text: string; version: string }>(details);
    expect(saved.text).toBe("---\ncreated: 2025-03-02T10:15\ntype: software\ntags:\n  - work\n---\n# Better app\n");

    const whole = await call(`${path}/file`, {
      method: "PUT",
      body: { version: saved.version, text: "---\nstatus: paused\n---\n# Whole\n" },
    });
    expect(await json<{ text: string }>(whole)).toMatchObject({ text: "---\nstatus: paused\n---\n# Whole\n" });
  });

  test("a project's details save the in-use flag, and read a status of an older page (#859)", async () => {
    const path = "/api/projects/2025-03-02-1015-example-app";
    const { version } = await json<{ version: string }>(await call(`${path}/file`));
    const body = { version, title: "Example app", status: "active", inUse: true, tags: [], repos: [] };
    const saved = await json<{ text: string; version: string }>(await call(`${path}/details`, { method: "PUT", body }));
    expect(saved.text).toContain("status: active\nin-use: true\n");

    // An older open page sends in-use as a status: it means closed and in use. It also sends back the
    // flag that this Eva gave it, which it cannot change, so the old status wins.
    const old = { version: saved.version, title: "Example app", status: "in-use", inUse: false, tags: [], repos: [] };
    const oldSaved = await json<{ text: string }>(await call(`${path}/details`, { method: "PUT", body: old }));
    expect(oldSaved.text).toContain("status: closed\nin-use: true\n");
  });

  test("a project's details save the closing date with the closed status (#826)", async () => {
    const path = "/api/projects/2025-03-02-1015-example-app";
    const { version } = await json<{ version: string }>(await call(`${path}/file`));
    const body = { version, title: "Example app", status: "closed", tags: [], repos: [], closed: "2026-10-01" };
    const saved = await json<{ text: string }>(await call(`${path}/details`, { method: "PUT", body }));
    expect(saved.text).toContain("status: closed\nclosed: 2026-10-01\n");
  });

  test("the form creates a project, and the list shows it", async () => {
    const form = { name: "New app", description: "Made from the form.", status: "paused", tags: ["web"] };
    const created = await call("/api/projects", { method: "POST", body: { ...form, github: false, drive: false } });
    expect(created.status).toBe(201);
    const result = await json<{ projectId: string; github: unknown; drive: unknown }>(created);
    expect(result).toMatchObject({ github: null, drive: null });
    expect(result.projectId).toEndWith("-new-app");

    const listed = await json<{ id: string; description: string }[]>(
      await call("/api/projects?text=new&status=paused"),
    );
    expect(listed).toMatchObject([{ id: result.projectId, description: "Made from the form." }]);
    // An older open page filters by idea, which reads as paused (#859).
    const old = await json<{ id: string }[]>(await call("/api/projects?text=new&status=idea"));
    expect(old).toMatchObject([{ id: result.projectId }]);

    const again = await call("/api/projects", { method: "POST", body: { ...form, github: false, drive: false } });
    expect(again.status).toBe(400);
    expect((await call("/api/projects", { method: "POST", body: { ...form, status: "dreaming" } })).status).toBe(400);
  });

  test("a new project reads the old github: true as a repository, and refuses an unknown type", async () => {
    const form = { description: "", status: "paused", tags: [], drive: false };
    const old = await call("/api/projects", { method: "POST", body: { ...form, name: "Old page app", github: true } });
    // This Eva has no GitHub login, so the repository step says so: the page asked for one.
    expect(await json<{ github: unknown; setup: unknown }>(old)).toMatchObject({
      github: { problem: expect.stringContaining("Log in to GitHub") as string },
      setup: null,
    });
    const unknown = { ...form, name: "Typed app", repository: { type: "widget-like", visibility: "public" } };
    expect((await call("/api/projects", { method: "POST", body: unknown })).status).toBe(400);
  });

  test("a project save: a stale version is a 409, a bad file or value a 400, an unknown project a 404", async () => {
    const path = "/api/projects/2025-03-02-1015-example-app";
    const stale = await call(`${path}/file`, { method: "PUT", body: { version: "old", text: "---\n---\n" } });
    expect(stale.status).toBe(409);
    expect(await json<{ code: string }>(stale)).toMatchObject({ code: "project_changed" });
    const { version } = await json<{ version: string }>(await call(`${path}/file`));
    const bad = await call(`${path}/file`, { method: "PUT", body: { version, text: "no front matter\n" } });
    expect(bad.status).toBe(400);
    const refused = await json<{ error: string; code: string }>(bad);
    expect(refused.code).toBe("project_invalid");
    expect(refused.error).toContain("front matter");
    const body = { version, title: "x", status: "active", tags: ["two words"], repos: [] };
    expect((await call(`${path}/details`, { method: "PUT", body })).status).toBe(400);
    expect((await call(`${path}/details`, { method: "PUT", body: { ...body, status: "dreaming" } })).status).toBe(400);
    const missing = await call("/api/projects/missing/file");
    expect(missing.status).toBe(404);
    expect(await json<{ code: string }>(missing)).toMatchObject({ code: "project_not_found" });
    expect((await call("/api/projects/%E0/file")).status).toBe(400);
  });
});
