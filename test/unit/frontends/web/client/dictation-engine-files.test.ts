import { describe, expect, test } from "bun:test";
import {
  checkedBytes,
  engineData,
  engineModules,
  isPinnedAddress,
  loadEngineFiles,
  rewrittenImports,
  runtimeScript,
  runtimeWasm,
  sha256Hex,
  type EngineFile,
} from "../../../../../src/frontends/web/client/dictation-engine-files.ts";

const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer;

async function fileOf(name: string, text: string): Promise<EngineFile> {
  return { name, url: `https://files.example/${name}`, sha256: await sha256Hex(bytesOf(text)) };
}

describe("dictation engine files", () => {
  test("a checksum is the SHA-256 of the bytes, in hex", async () => {
    expect(await sha256Hex(bytesOf("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  test("a file with the pinned checksum passes", async () => {
    const file = await fileOf("a.js", "export const a = 1;");
    const bytes = await checkedBytes(file, () => Promise.resolve(bytesOf("export const a = 1;")));
    expect(new TextDecoder().decode(bytes)).toBe("export const a = 1;");
  });

  test("a changed file never runs: the check names it", async () => {
    const file = await fileOf("a.js", "export const a = 1;");
    const read = (): Promise<ArrayBuffer> => Promise.resolve(bytesOf("export const a = 2;"));
    expect(checkedBytes(file, read)).rejects.toThrow("a.js");
  });

  test("an import of another module becomes the address of its checked copy", () => {
    const urls = new Map([["features", "blob:features"]]);
    const text = 'import { logMel } from "./features.js";\nexport { x } from "./features.js";';
    expect(rewrittenImports("asr", text, urls, "blob:runtime")).toBe(
      'import { logMel } from "blob:features";\nexport { x } from "blob:features";',
    );
  });

  test("the import of the runtime from its CDN becomes the address of the checked runtime", () => {
    const text = 'export * from "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs";';
    expect(rewrittenImports("ort", text, new Map(), "blob:runtime")).toBe('export * from "blob:runtime";');
  });

  test("an import that Eva did not check stops the load", () => {
    expect(() => rewrittenImports("asr", 'import "./other.js";', new Map(), "blob:runtime")).toThrow("./other.js");
    expect(() => rewrittenImports("asr", 'import "https://other.example/x.js";', new Map(), "blob:runtime")).toThrow(
      "https://other.example/x.js",
    );
  });

  test("an import in single quotes stops the load, because the rewrite reads double quotes only", () => {
    expect(() => rewrittenImports("asr", "import { a } from './features.js';", new Map(), "blob:runtime")).toThrow(
      "single quotes",
    );
    expect(() => rewrittenImports("asr", "import'./features.js';", new Map(), "blob:runtime")).toThrow("single quotes");
  });

  test("a dynamic import stops the load, because no check covers it", () => {
    expect(() =>
      rewrittenImports("asr", 'const m = await import("./features.js");', new Map(), "blob:runtime"),
    ).toThrow("import(");
  });

  test("each module comes after the modules that it imports", () => {
    const names = engineModules.map((module) => module.name);
    const before = (first: string, second: string): boolean => names.indexOf(first) < names.indexOf(second);
    expect(before("features", "guard")).toBe(true);
    expect(before("guard", "gpu_decoder")).toBe(true);
    expect(before("ort", "asr")).toBe(true);
    expect(before("modelstore", "asr")).toBe(true);
    expect(before("features", "live")).toBe(true);
  });

  test("every file has a fixed version and a checksum", () => {
    for (const file of [...engineModules, ...engineData, runtimeScript, runtimeWasm]) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.url).toMatch(/\/resolve\/[0-9a-f]{40}\/|@\d+\.\d+\.\d+\//);
    }
  });

  test("only an address under a fixed version counts as expected", () => {
    for (const file of [...engineModules, ...engineData, runtimeScript, runtimeWasm]) {
      expect(isPinnedAddress(file.url)).toBe(true);
    }
    expect(isPinnedAddress("https://huggingface.co/spaces/rjwittams/earshot/resolve/main/js/asr.js")).toBe(false);
    expect(isPinnedAddress("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0/dist/ort.mjs")).toBe(false);
  });

  test("the load checks each file, and gives each module the addresses of the earlier ones", async () => {
    const first = await fileOf("first", "export const one = 1;");
    const second = await fileOf("second", 'import { one } from "./first.js";');
    const script = await fileOf("runtime.mjs", "export const ort = 1;");
    const wasm = await fileOf("runtime.wasm", "wasm");
    const texts = new Map([
      [first.url, "export const one = 1;"],
      [second.url, 'import { one } from "./first.js";'],
      [script.url, "export const ort = 1;"],
      [wasm.url, "wasm"],
    ]);
    const made: string[] = [];
    const loaded = await loadEngineFiles({
      modules: [first, second],
      script,
      wasm,
      read: (url) => Promise.resolve(bytesOf(texts.get(url) ?? "")),
      toUrl: (text) => {
        made.push(text);
        return `blob:${String(made.length)}`;
      },
    });
    expect(made).toEqual(["export const ort = 1;", "export const one = 1;", 'import { one } from "blob:2";']);
    expect(loaded.runtimeUrl).toBe("blob:1");
    expect(loaded.moduleUrls.get("second")).toBe("blob:3");
    expect(new TextDecoder().decode(loaded.wasm)).toBe("wasm");
  });
});
