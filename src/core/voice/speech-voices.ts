/**
 * The Piper voices that read aloud can use on Eva's machine (#1253). Each file comes from one fixed commit of the
 * Piper voices on Hugging Face, checked against its checksum. The newer files hold phonemes of two characters, and
 * Piper 2023.11.14-2 refuses them, so the commit is the one of the tag `v1.0.0`.
 */
import { join } from "node:path";
import { baseLanguage } from "../../shared/read-aloud.ts";

export interface SpeechVoiceFile {
  /** The path in the Piper voices, which can hold a letter with an accent. */
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface SpeechVoice {
  /** Plain letters only, so a file name on Windows has no accent. */
  readonly id: string;
  /** Such as `es`. */
  readonly language: string;
  /** The voice's name, and its country when the language has voices of more than one country. */
  readonly name: string;
  /** Piper's cards rarely say it: it comes from the pitch of each voice's sample. */
  readonly gender: "woman" | "man";
  /** The model, 28 to 114 MB. */
  readonly model: SpeechVoiceFile;
  /** The settings of the model, which Piper reads beside it. */
  readonly config: SpeechVoiceFile;
}

/** A fixed commit, so a file never changes under its checksum. */
export const speechVoiceSource =
  "https://huggingface.co/rhasspy/piper-voices/resolve/375a0fe641dea077c2a47b4e9a056d6da521eed3";

/**
 * A few voices for each language, a medium one where Piper has it. The first voice reads a language that the person
 * gave no voice, so it is a woman's voice: Eva is a woman (#1286). Each language also offers a man's voice.
 */
export const speechVoices: readonly SpeechVoice[] = [
  {
    id: "en_US-lessac-medium",
    language: "en",
    name: "Lessac, United States",
    gender: "woman",
    model: {
      path: "en/en_US/lessac/medium/en_US-lessac-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f",
    },
    config: {
      path: "en/en_US/lessac/medium/en_US-lessac-medium.onnx.json",
      sizeBytes: 4_885,
      sha256: "efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0",
    },
  },
  {
    id: "en_GB-alba-medium",
    language: "en",
    name: "Alba, United Kingdom",
    gender: "woman",
    model: {
      path: "en/en_GB/alba/medium/en_GB-alba-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "401369c4a81d09fdd86c32c5c864440811dbdcc66466cde2d64f7133a66ad03b",
    },
    config: {
      path: "en/en_GB/alba/medium/en_GB-alba-medium.onnx.json",
      sizeBytes: 4_888,
      sha256: "aa965a2f02ecced632c2694e1fc72bbff6d65f265fab567ca945918c73dd89f4",
    },
  },
  {
    id: "en_US-amy-medium",
    language: "en",
    name: "Amy, United States",
    gender: "woman",
    model: {
      path: "en/en_US/amy/medium/en_US-amy-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "b3a6e47b57b8c7fbe6a0ce2518161a50f59a9cdd8a50835c02cb02bdd6206c18",
    },
    config: {
      path: "en/en_US/amy/medium/en_US-amy-medium.onnx.json",
      sizeBytes: 4_882,
      sha256: "95a23eb4d42909d38df73bb9ac7f45f597dbfcde2d1bf9526fdeaf5466977d77",
    },
  },
  {
    id: "en_US-kristin-medium",
    language: "en",
    name: "Kristin, United States",
    gender: "woman",
    model: {
      path: "en/en_US/kristin/medium/en_US-kristin-medium.onnx",
      sizeBytes: 63_531_379,
      sha256: "5849957f929cbf720c258f8458692d6103fff2f0e3d3b19c8259474bb06a18d4",
    },
    config: {
      path: "en/en_US/kristin/medium/en_US-kristin-medium.onnx.json",
      sizeBytes: 4_968,
      sha256: "5681426d4aead22195de70531eeeeddb46493cfaffc5764b2ea3db73428b651c",
    },
  },
  {
    id: "en_US-ryan-medium",
    language: "en",
    name: "Ryan, United States",
    gender: "man",
    model: {
      path: "en/en_US/ryan/medium/en_US-ryan-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "abf4c274862564ed647ba0d2c47f8ee7c9b717d27bdad9219100eb310db4047a",
    },
    config: {
      path: "en/en_US/ryan/medium/en_US-ryan-medium.onnx.json",
      sizeBytes: 4_883,
      sha256: "44034c056cb15681b2ad494307c7f3f2e4499d1253c700c711fa0a4607ffe78d",
    },
  },
  {
    id: "en_GB-alan-medium",
    language: "en",
    name: "Alan, United Kingdom",
    gender: "man",
    model: {
      path: "en/en_GB/alan/medium/en_GB-alan-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "0a309668932205e762801f1efc2736cd4b0120329622adf62be09e56339d3330",
    },
    config: {
      path: "en/en_GB/alan/medium/en_GB-alan-medium.onnx.json",
      sizeBytes: 4_888,
      sha256: "c0f0d124e5895c00e7c03b35dcc8287f319a6998a365b182deb5c8e752ee8c1e",
    },
  },
  {
    id: "es_MX-claude-high",
    language: "es",
    name: "Claude, Mexico",
    gender: "woman",
    model: {
      path: "es/es_MX/claude/high/es_MX-claude-high.onnx",
      sizeBytes: 63_122_309,
      sha256: "3ef40a71ea63852cd8ab7e6fa7d2ecdcfa67a0b47c9c48e3f10e02ee02083ea0",
    },
    config: {
      path: "es/es_MX/claude/high/es_MX-claude-high.onnx.json",
      sizeBytes: 4_963,
      sha256: "1afc81f703c0e4cb3b4d7c0dca096b8b54a98806807f0170cf5eb5557723c12d",
    },
  },
  {
    id: "es_AR-daniela-high",
    language: "es",
    name: "Daniela, Argentina",
    gender: "woman",
    model: {
      path: "es/es_AR/daniela/high/es_AR-daniela-high.onnx",
      sizeBytes: 114_199_011,
      sha256: "7ceb1fc0dab349418c5b54a639ae9ee595212d7c9ea422220d8419163d5cc985",
    },
    config: {
      path: "es/es_AR/daniela/high/es_AR-daniela-high.onnx.json",
      sizeBytes: 7_248,
      sha256: "aedbf69647e1d754c62ecf8e0366ca5f16af3e768e3c6b5329af6eb6bde3852b",
    },
  },
  {
    id: "es_ES-davefx-medium",
    language: "es",
    name: "Davefx, Spain",
    gender: "man",
    model: {
      path: "es/es_ES/davefx/medium/es_ES-davefx-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "6658b03b1a6c316ee4c265a9896abc1393353c2d9e1bca7d66c2c442e222a917",
    },
    config: {
      path: "es/es_ES/davefx/medium/es_ES-davefx-medium.onnx.json",
      sizeBytes: 4_817,
      sha256: "0e0dda87c732f6f38771ff274a6380d9252f327dca77aa2963d5fbdf9ec54842",
    },
  },
  {
    id: "es_MX-ald-medium",
    language: "es",
    name: "Ald, Mexico",
    gender: "man",
    model: {
      path: "es/es_MX/ald/medium/es_MX-ald-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "019b3803293c93e34a206dd2e53a3889209a514e786fd7144f7b70196c579b63",
    },
    config: {
      path: "es/es_MX/ald/medium/es_MX-ald-medium.onnx.json",
      sizeBytes: 4_889,
      sha256: "efab736e62e5321dd5d063d1b46e63c59ce655419816355b81d025c1a8d6b03c",
    },
  },
  {
    id: "ca_ES-upc_ona-medium",
    language: "ca",
    name: "Ona",
    gender: "woman",
    model: {
      path: "ca/ca_ES/upc_ona/medium/ca_ES-upc_ona-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "fdb652db8c11a4475527346cf3241cb064d1ba393cf370f3f2ec09a872d118fd",
    },
    config: {
      path: "ca/ca_ES/upc_ona/medium/ca_ES-upc_ona-medium.onnx.json",
      sizeBytes: 4_875,
      sha256: "7f76acc9c06f4eda9e6aef2997b75782d97855aab48d4b401eb956a6e655eddc",
    },
  },
  {
    // Piper has no Catalan man's voice of better quality.
    id: "ca_ES-upc_pau-x_low",
    language: "ca",
    name: "Pau",
    gender: "man",
    model: {
      path: "ca/ca_ES/upc_pau/x_low/ca_ES-upc_pau-x_low.onnx",
      sizeBytes: 28_130_791,
      sha256: "c936a1a78b0a795af3c2422a0f2edb26303c389ff961616902ba12e26b489071",
    },
    config: {
      path: "ca/ca_ES/upc_pau/x_low/ca_ES-upc_pau-x_low.onnx.json",
      sizeBytes: 4_159,
      sha256: "f3e76f0640c73a0a87482b37e5c85dd93532127f81e37ea2875e0dace28bb1e2",
    },
  },
  {
    id: "fr_FR-siwis-medium",
    language: "fr",
    name: "Siwis",
    gender: "woman",
    model: {
      path: "fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "641d1ab097da2b81128c076810edb052b385decc8be3381814802a64a73baf99",
    },
    config: {
      path: "fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx.json",
      sizeBytes: 4_875,
      sha256: "39479916c2db192b5ac9764daddd0c744d83e023ad890c6976c0633ae4df8959",
    },
  },
  {
    id: "fr_FR-tom-medium",
    language: "fr",
    name: "Tom",
    gender: "man",
    model: {
      path: "fr/fr_FR/tom/medium/fr_FR-tom-medium.onnx",
      sizeBytes: 63_511_038,
      sha256: "bf65074ccdeeeeaa832e75edb1c0a513c01c9a972bdf085ff8a6e71ea234fd41",
    },
    config: {
      path: "fr/fr_FR/tom/medium/fr_FR-tom-medium.onnx.json",
      sizeBytes: 4_959,
      sha256: "2f7f885ad5a0aad802e3cc24e4f57239febdcb142b4876de5d238094674361cc",
    },
  },
  {
    // Piper has no German woman's voice of medium quality. A woman's voice comes first all the same.
    id: "de_DE-kerstin-low",
    language: "de",
    name: "Kerstin",
    gender: "woman",
    model: {
      path: "de/de_DE/kerstin/low/de_DE-kerstin-low.onnx",
      sizeBytes: 63_104_526,
      sha256: "d352a7641892cebf2903859af94e9ba81a141110215fe3943bcda7f7da401b7a",
    },
    config: {
      path: "de/de_DE/kerstin/low/de_DE-kerstin-low.onnx.json",
      sizeBytes: 4_158,
      sha256: "56e708556b7b9b7a53c4f8957e021421e69f11a600962bba554cffbe72cf2d47",
    },
  },
  {
    id: "de_DE-ramona-low",
    language: "de",
    name: "Ramona",
    gender: "woman",
    model: {
      path: "de/de_DE/ramona/low/de_DE-ramona-low.onnx",
      sizeBytes: 63_104_526,
      sha256: "a1068592532aad8c49bf3d1a01b8749c11d7dba726689ee28ad64e7b627ae4c5",
    },
    config: {
      path: "de/de_DE/ramona/low/de_DE-ramona-low.onnx.json",
      sizeBytes: 4_157,
      sha256: "64906ab7a050ac685fa3dcea044baa798f67ed77be164f9c668a69298c6487d2",
    },
  },
  {
    id: "de_DE-thorsten-medium",
    language: "de",
    name: "Thorsten",
    gender: "man",
    model: {
      path: "de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "7e64762d8e5118bb578f2eea6207e1a35a8e0c30595010b666f983fc87bb7819",
    },
    config: {
      path: "de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx.json",
      sizeBytes: 4_819,
      sha256: "974adee790533adb273a1ac88f49027d2a1b8f0f2cf4905954a4791e79264e85",
    },
  },
  {
    id: "it_IT-paola-medium",
    language: "it",
    name: "Paola",
    gender: "woman",
    model: {
      path: "it/it_IT/paola/medium/it_IT-paola-medium.onnx",
      sizeBytes: 63_511_038,
      sha256: "6fc918b5a0ea6137382833dddfa567bffbe6a5060c02043c87192ee59c04210c",
    },
    config: {
      path: "it/it_IT/paola/medium/it_IT-paola-medium.onnx.json",
      sizeBytes: 7_099,
      sha256: "aea19c0a7fce29fbc359b93f10e7902854401e4c95ae2ea328ae516b15d296cf",
    },
  },
  {
    // Piper has no Italian man's voice of better quality.
    id: "it_IT-riccardo-x_low",
    language: "it",
    name: "Riccardo",
    gender: "man",
    model: {
      path: "it/it_IT/riccardo/x_low/it_IT-riccardo-x_low.onnx",
      sizeBytes: 28_130_791,
      sha256: "1368de15f123275a7ef951c9e5e30be0f58a032daa14a0da44037443c1d1d21b",
    },
    config: {
      path: "it/it_IT/riccardo/x_low/it_IT-riccardo-x_low.onnx.json",
      sizeBytes: 4_161,
      sha256: "146ab9c634afe524e9fb7530f2510df7a42fb1db56b52658ca1fb3d98001a62a",
    },
  },
  // Piper v1.0.0 has no woman's voice in Portuguese.
  {
    id: "pt_BR-faber-medium",
    language: "pt",
    name: "Faber, Brazil",
    gender: "man",
    model: {
      path: "pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "858555e3a064209c57088fe6bd70c4c3dc54d03eaa00c45d5ecaf43a33f95aa7",
    },
    config: {
      path: "pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx.json",
      sizeBytes: 4_855,
      sha256: "7e694de195ae3fc36dd732c445eb04fb49b649854893cb5506b978f0d50a1d6f",
    },
  },
  {
    id: "pt_PT-tugao-medium",
    language: "pt",
    name: "Tugão, Portugal",
    gender: "man",
    model: {
      path: "pt/pt_PT/tugão/medium/pt_PT-tugão-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "223a7aaca69a155c61897e8ada7c3b13bc306e16c72dbb9c2fed733e2b0927d4",
    },
    config: {
      path: "pt/pt_PT/tugão/medium/pt_PT-tugão-medium.onnx.json",
      sizeBytes: 5_026,
      sha256: "fe0918dfc0f1a89264a6eea4afe8e95d8e9fed3cc6c81b5c2f87fcb2b50c7320",
    },
  },
  {
    id: "nl_BE-nathalie-medium",
    language: "nl",
    name: "Nathalie, Belgium",
    gender: "woman",
    model: {
      path: "nl/nl_BE/nathalie/medium/nl_BE-nathalie-medium.onnx",
      sizeBytes: 63_201_294,
      sha256: "49cf48023861f9fd42e13a8632f068fee67d1ce244a6ee38f29595afbf0a6be4",
    },
    config: {
      path: "nl/nl_BE/nathalie/medium/nl_BE-nathalie-medium.onnx.json",
      sizeBytes: 4_879,
      sha256: "4704af2736022e910a3f32672480d5530dd39da5c2bcc079f315f604166ff0de",
    },
  },
  {
    id: "nl_NL-pim-medium",
    language: "nl",
    name: "Pim, Netherlands",
    gender: "man",
    model: {
      path: "nl/nl_NL/pim/medium/nl_NL-pim-medium.onnx",
      sizeBytes: 63_516_050,
      sha256: "403e58c3675c394f505c2428117bf34cc56e9542dcf6eadbdd3a84706c12e048",
    },
    config: {
      path: "nl/nl_NL/pim/medium/nl_NL-pim-medium.onnx.json",
      sizeBytes: 5_037,
      sha256: "08b58456ca00cf77123826b1712758f99d5fd19ddfb7ec7da8e1a715b047f642",
    },
  },
  {
    id: "nl_NL-ronnie-medium",
    language: "nl",
    name: "Ronnie, Netherlands",
    gender: "man",
    model: {
      path: "nl/nl_NL/ronnie/medium/nl_NL-ronnie-medium.onnx",
      sizeBytes: 62_950_044,
      sha256: "ac9aba346d2088ed1ddea646a843ef97dc8e1514cc75e969c90a0c843bb5cbf5",
    },
    config: {
      path: "nl/nl_NL/ronnie/medium/nl_NL-ronnie-medium.onnx.json",
      sizeBytes: 5_040,
      sha256: "4329a4deb198d119b7f7364173e388afb8efec9eca10e849f9394aa1a92bb7bc",
    },
  },
];

export function findSpeechVoice(id: string): SpeechVoice | null {
  return speechVoices.find((voice) => voice.id === id) ?? null;
}

/** The voices of a language, such as `es` or `pt-BR`. */
export function speechVoicesOf(language: string): SpeechVoice[] {
  const wanted = baseLanguage(language);
  return speechVoices.filter((voice) => voice.language === wanted);
}

/** The folder of the voices in the instance's home. Each instance keeps its own, as with the whisper models. */
export function speechVoiceFolder(homeRoot: string): string {
  return join(homeRoot, "speech");
}

/** Where the two files of a voice live. Piper finds the settings beside the model by their name. */
export function speechVoiceFiles(homeRoot: string, voice: SpeechVoice): { model: string; config: string } {
  const model = join(speechVoiceFolder(homeRoot), `${voice.id}.onnx`);
  return { model, config: `${model}.json` };
}
