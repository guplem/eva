/**
 * The outside files of the dictation experiment (#1375), each from one fixed version and with its checksum.
 * The engine is Earshot (github.com/rjwittams/earshot, Apache 2.0) on ONNX Runtime Web. Eva runs its compiled
 * modules and copies none of them. A module runs with the rights of the page, so Eva runs a file only after its
 * bytes match the checksum here.
 */

export interface EngineFile {
  /** The name that another module imports it by, without `./` and `.js`. */
  readonly name: string;
  readonly url: string;
  readonly sha256: string;
}

/** A fixed commit of the Earshot Space, so a file never changes under its checksum. */
export const earshotBase =
  "https://huggingface.co/spaces/rjwittams/earshot/resolve/8efad9a665ed9f2fa683be071633abaa46d8ac5c/";

/** A fixed commit of Cohere Transcribe 2 Nano in 4 bits. The engine reads the weights from here. */
export const modelBase =
  "https://huggingface.co/rjwittams/cohere-transcribe-2-nano-onnx-q4/resolve/9cc0018099d977756fb517f2f03c118a7661b661/";

const runtimeBase = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";

const earshotModule = (name: string, sha256: string): EngineFile => ({
  name,
  url: `${earshotBase}js/${name}.js`,
  sha256,
});

/** In the order of their imports: each module comes after the modules that it imports. */
export const engineModules: readonly EngineFile[] = [
  earshotModule("features", "4a864b223de7606f0234c419ee441ccd6d5303d100f0f39e350ec445f2f29281"),
  earshotModule("tokenizer", "d514269ac8bb86c4065338afa19288e1ec41219fa4c5b7f0086a81b75271e4e3"),
  earshotModule("align", "509a3efbafabadf8b0bdc600a54f017d054c4f0e362de781498683812ea805c0"),
  earshotModule("ortlock", "d31c5f0e2180957ca0b1db612d8c0c6aa85558bf8493791c2857812dfc15a1bb"),
  earshotModule("modelstore", "44177e85f805c013959ccf960f4d2a4cf43b91643a66a4f2af7dd9db18c11439"),
  earshotModule("guard", "59ebb2a91e46656da3f5346877d468d8e9ed6530d906c23a4e60101c350ed11c"),
  earshotModule("gpu_decoder", "c19cdfe4dbac1ae2102f84666b53fe0995da498f729b4f99b5e7f3990f154ea4"),
  earshotModule("ort", "5475562dac1b3e35301d2a771b34a6f76414c04d43dccfc475cda4b20bd67de6"),
  earshotModule("asr", "150ac0aae57573d162397c9f11fea2b1d89abe36ad220d92c0106f996fd0b555"),
  earshotModule("live", "a58eebabb2e3f7624df9c326072deb6d201e26bd5c754a94346199b17177301b"),
];

/** The one-file build: it holds its own glue code, so the runtime imports no second script. */
export const runtimeScript: EngineFile = {
  name: "runtime",
  url: `${runtimeBase}ort.webgpu.bundle.min.mjs`,
  sha256: "c90275ffcd0e74e8929f527840ce9339399bfd45f11a74887e4b81a893907b70",
};

export const runtimeWasm: EngineFile = {
  name: "runtime-wasm",
  url: `${runtimeBase}ort-wasm-simd-threaded.asyncify.wasm`,
  sha256: "ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec",
};

/**
 * The small data files that the engine reads by itself, with no check of its own. Eva reads and checks them
 * once before the engine loads: a changed file then stops the load. The engine reads them again by itself, so
 * this is no guard against a host that answers two reads differently. They are data, never code. The large
 * weights have no check: they are data for the runtime, from a fixed commit.
 */
export const engineData: readonly EngineFile[] = [
  {
    name: "mel_filters.bin",
    url: `${earshotBase}assets/mel_filters.bin`,
    sha256: "bce5ec5f194a5913f6508cee5a85512e7bad2352db8fc28f5c6ff75af8b09137",
  },
  {
    name: "tokenizer.json",
    url: `${earshotBase}assets/tokenizer.json`,
    sha256: "7f70ce599e9f1d768ad1bc2fade074711718893584993d1e947ac4417694d3e9",
  },
  {
    name: "ctc_tokenizer.json",
    url: `${earshotBase}assets/ctc_tokenizer.json`,
    sha256: "44df04c3e6aa820c49258aa56512735df67e6d948e0317eb911a2eef52572c8b",
  },
  {
    name: "manifest.json",
    url: `${modelBase}manifest.json`,
    sha256: "2d00d8b638c7d4e9cd8c7e32e509b55bb57f6f384fbabd7a0c89dbc4b14a9970",
  },
];

/** True for an address that the experiment expects: a fixed file here, or a file under a fixed commit. */
export function isPinnedAddress(url: string): boolean {
  return url.startsWith(earshotBase) || url.startsWith(modelBase) || url.startsWith(runtimeBase);
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The bytes of a file, only when they match its checksum. */
export async function checkedBytes(
  file: EngineFile,
  read: (url: string) => Promise<ArrayBuffer>,
): Promise<ArrayBuffer> {
  const bytes = await read(file.url);
  const found = await sha256Hex(bytes);
  if (found !== file.sha256) {
    throw new Error(`The file ${file.name} is not the one that Eva expects, so the experiment does not run it.`);
  }
  return bytes;
}

const runtimeImport = "https://cdn.jsdelivr.net/npm/onnxruntime-web@";

/**
 * The text of a module with each import changed to the address of a checked copy. A module that Eva loads from
 * a blob address cannot find its neighbours by a relative path. An import that has no checked copy stops the
 * load, and so does a dynamic import, which this function cannot follow.
 */
export function rewrittenImports(
  name: string,
  text: string,
  moduleUrls: ReadonlyMap<string, string>,
  runtimeUrl: string,
): string {
  if (/\b(from|import)\s*'/.test(text)) {
    throw new Error(`The module ${name} has an import in single quotes, which the rewrite does not read.`);
  }
  if (/\bimport\s*\(/.test(text)) {
    throw new Error(`The module ${name} has a dynamic import(, which Eva cannot check.`);
  }
  return text.replace(/(\bfrom\s*|\bimport\s*)"([^"]+)"/g, (_whole, head: string, target: string) => {
    if (target.startsWith(runtimeImport)) return `${head}"${runtimeUrl}"`;
    const neighbour = /^\.\/(\w+)\.js$/.exec(target)?.[1];
    const address = neighbour === undefined ? undefined : moduleUrls.get(neighbour);
    if (address === undefined) throw new Error(`The module ${name} imports ${target}, which Eva did not check.`);
    return `${head}"${address}"`;
  });
}

export interface LoadedEngineFiles {
  readonly runtimeUrl: string;
  /** The address of the checked copy of each module, by its name. */
  readonly moduleUrls: ReadonlyMap<string, string>;
  readonly wasm: ArrayBuffer;
}

/** Reads and checks every code file, and gives each one an address that the page can import. */
export async function loadEngineFiles(source: {
  readonly modules: readonly EngineFile[];
  readonly script: EngineFile;
  readonly wasm: EngineFile;
  readonly read: (url: string) => Promise<ArrayBuffer>;
  /** Makes an address for the text of a module, such as a blob address. */
  readonly toUrl: (text: string) => string;
}): Promise<LoadedEngineFiles> {
  const decoder = new TextDecoder();
  const runtimeUrl = source.toUrl(decoder.decode(await checkedBytes(source.script, source.read)));
  const moduleUrls = new Map<string, string>();
  for (const module of source.modules) {
    const text = decoder.decode(await checkedBytes(module, source.read));
    moduleUrls.set(module.name, source.toUrl(rewrittenImports(module.name, text, moduleUrls, runtimeUrl)));
  }
  return { runtimeUrl, moduleUrls, wasm: await checkedBytes(source.wasm, source.read) };
}
