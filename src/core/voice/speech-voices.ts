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
  /** The voice's name, and its country when the language has more than one voice. */
  readonly name: string;
  /** The model, about 63 MB. */
  readonly model: SpeechVoiceFile;
  /** The settings of the model, which Piper reads beside it. */
  readonly config: SpeechVoiceFile;
}

/** A fixed commit, so a file never changes under its checksum. */
export const speechVoiceSource =
  "https://huggingface.co/rhasspy/piper-voices/resolve/375a0fe641dea077c2a47b4e9a056d6da521eed3";

/** One or two voices of medium quality for each language of read aloud: a long list is hard to choose from. */
export const speechVoices: readonly SpeechVoice[] = [
  {
    id: "en_US-lessac-medium",
    language: "en",
    name: "Lessac, United States",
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
    id: "es_ES-davefx-medium",
    language: "es",
    name: "Davefx, Spain",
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
    id: "es_MX-claude-high",
    language: "es",
    name: "Claude, Mexico",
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
    id: "ca_ES-upc_ona-medium",
    language: "ca",
    name: "Ona",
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
    id: "fr_FR-siwis-medium",
    language: "fr",
    name: "Siwis",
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
    id: "de_DE-thorsten-medium",
    language: "de",
    name: "Thorsten",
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
    id: "pt_BR-faber-medium",
    language: "pt",
    name: "Faber, Brazil",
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
    id: "nl_NL-pim-medium",
    language: "nl",
    name: "Pim, Netherlands",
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
    id: "nl_BE-nathalie-medium",
    language: "nl",
    name: "Nathalie, Belgium",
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
