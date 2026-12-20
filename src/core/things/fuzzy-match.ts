/**
 * The fuzzy text matcher of the original app (#1450): a port of the Dart package `fuzzywuzzy` 1.1.6, which ports the
 * Python `fuzzywuzzy` with `python-Levenshtein`. Each score goes from 0 to 100, higher for a more similar text.
 * The port keeps every step, also the order of the edit operations, because the matching blocks of the partial
 * ratio depend on it. A different algorithm would give the original's results only most of the time.
 * Lengths and characters are UTF-16 code units, as in Dart.
 */

type EditType = "delete" | "insert" | "replace";

interface EditOp {
  readonly type: EditType;
  readonly spos: number;
  readonly dpos: number;
}

interface MatchingBlock {
  readonly spos: number;
  readonly dpos: number;
  readonly length: number;
}

function codes(text: string): Uint16Array {
  const result = new Uint16Array(text.length);
  for (let index = 0; index < text.length; index++) result[index] = text.charCodeAt(index);
  return result;
}

/** The edit operations that turn [s1] into [s2], in the order of `python-Levenshtein`. */
function editOps(s1: string, s2: string): EditOp[] {
  let len1 = s1.length;
  let len2 = s2.length;
  const c1 = codes(s1);
  const c2 = codes(s2);
  let p1 = 0;
  let p2 = 0;
  let offset = 0;
  while (len1 > 0 && len2 > 0 && c1[p1] === c2[p2]) {
    len1--;
    len2--;
    p1++;
    p2++;
    offset++;
  }
  while (len1 > 0 && len2 > 0 && c1[p1 + len1 - 1] === c2[p2 + len2 - 1]) {
    len1--;
    len2--;
  }
  len1++;
  len2++;
  const matrix = new Int32Array(len1 * len2);
  for (let i = 0; i < len2; i++) matrix[i] = i;
  for (let i = 1; i < len1; i++) matrix[len2 * i] = i;
  for (let i = 1; i < len1; i++) {
    let previous = (i - 1) * len2;
    let current = i * len2;
    const end = current + len2 - 1;
    const char1 = c1[p1 + i - 1];
    let char2 = p2;
    let x = i;
    current++;
    while (current <= end) {
      let c3 = (matrix[previous++] ?? 0) + (char1 === c2[char2++] ? 0 : 1);
      x++;
      if (x > c3) x = c3;
      c3 = (matrix[previous] ?? 0) + 1;
      if (x > c3) x = c3;
      matrix[current++] = x;
    }
  }
  return editOpsFromCostMatrix(len1, c1, p1, offset, len2, c2, p2, offset, matrix);
}

function editOpsFromCostMatrix(
  len1: number,
  c1: Uint16Array,
  p1: number,
  o1: number,
  len2: number,
  c2: Uint16Array,
  p2: number,
  o2: number,
  matrix: Int32Array,
): EditOp[] {
  const at = (index: number): number => matrix[index] ?? 0;
  let pos = at(len1 * len2 - 1);
  const ops = new Array<EditOp>(pos);
  let i = len1 - 1;
  let j = len2 - 1;
  let ptr = len1 * len2 - 1;
  let dir = 0;
  while (i > 0 || j > 0) {
    if (i !== 0 && j !== 0 && at(ptr) === at(ptr - len2 - 1) && c1[p1 + i - 1] === c2[p2 + j - 1]) {
      i--;
      j--;
      ptr -= len2 + 1;
      dir = 0;
      continue;
    }
    if (dir < 0 && j !== 0 && at(ptr) === at(ptr - 1) + 1) {
      ops[--pos] = { type: "insert", spos: i + o1, dpos: --j + o2 };
      ptr--;
      continue;
    }
    if (dir > 0 && i !== 0 && at(ptr) === at(ptr - len2) + 1) {
      ops[--pos] = { type: "delete", spos: --i + o1, dpos: j + o2 };
      ptr -= len2;
      continue;
    }
    if (i !== 0 && j !== 0 && at(ptr) === at(ptr - len2 - 1) + 1) {
      ops[--pos] = { type: "replace", spos: --i + o1, dpos: --j + o2 };
      ptr -= len2 + 1;
      dir = 0;
      continue;
    }
    if (dir === 0 && j !== 0 && at(ptr) === at(ptr - 1) + 1) {
      ops[--pos] = { type: "insert", spos: i + o1, dpos: --j + o2 };
      ptr--;
      dir = -1;
      continue;
    }
    if (dir === 0 && i !== 0 && at(ptr) === at(ptr - len2) + 1) {
      ops[--pos] = { type: "delete", spos: --i + o1, dpos: j + o2 };
      ptr -= len2;
      dir = 1;
      continue;
    }
    // The cost matrix always allows one of the steps above. Stop instead of a loop without end.
    break;
  }
  return ops;
}

/** The blocks of [s1] that are also in [s2], as `python-Levenshtein` finds them, with an empty block at the end. */
function matchingBlocks(s1: string, s2: string): MatchingBlock[] {
  const ops = editOps(s1, s2);
  const blocks: MatchingBlock[] = [];
  let spos = 0;
  let dpos = 0;
  let o = 0;
  while (o < ops.length) {
    const op = ops[o];
    if (op === undefined) break;
    if (spos < op.spos || dpos < op.dpos) {
      blocks.push({ spos, dpos, length: op.spos - spos });
      spos = op.spos;
      dpos = op.dpos;
    }
    const { type } = op;
    let next: EditOp | undefined;
    do {
      if (type !== "insert") spos++;
      if (type !== "delete") dpos++;
      o++;
      next = ops[o];
    } while (next?.type === type && spos === next.spos && dpos === next.dpos);
  }
  if (spos < s1.length || dpos < s2.length) blocks.push({ spos, dpos, length: s1.length - spos });
  blocks.push({ spos: s1.length, dpos: s2.length, length: 0 });
  return blocks;
}

/**
 * The edit distance where a change counts as a delete and an insert, as `levEditDistance` with a cost of 1 for
 * a change. It equals the sum of the lengths minus twice their longest common subsequence.
 */
function indelDistance(s1: string, s2: string): number {
  // The longer text goes in the inner loop, with no new row at each step: the search runs at each key, over every Thing.
  const [a, b] = s1.length < s2.length ? [codes(s1), codes(s2)] : [codes(s2), codes(s1)];
  let row = new Int32Array(b.length + 1);
  let next = new Int32Array(b.length + 1);
  for (const char of a) {
    for (let j = 1; j <= b.length; j++)
      next[j] = char === b[j - 1] ? (row[j - 1] ?? 0) + 1 : Math.max(row[j] ?? 0, next[j - 1] ?? 0);
    [row, next] = [next, row];
  }
  return a.length + b.length - 2 * (row[b.length] ?? 0);
}

/** The similarity from 0 to 1. Two empty texts give NaN, as in Dart. */
function similarity(s1: string, s2: string): number {
  const sum = s1.length + s2.length;
  return (sum - indelDistance(s1, s2)) / sum;
}

/** Dart's `round` on a score. A NaN score, from two empty texts, counts as 0 instead of an error. */
const score = (value: number): number => (Number.isNaN(value) ? 0 : Math.round(value));

export function ratio(s1: string, s2: string): number {
  return score(100 * similarity(s1, s2));
}

export function partialRatio(s1: string, s2: string): number {
  const [shorter, longer] = s1.length < s2.length ? [s1, s2] : [s2, s1];
  let best: number | null = null;
  for (const block of matchingBlocks(shorter, longer)) {
    const start = Math.max(block.dpos - block.spos, 0);
    const end = Math.min(start + shorter.length, longer.length);
    const value = similarity(shorter, longer.substring(start, end));
    if (Number.isNaN(value)) continue;
    if (value > 0.995) return 100;
    best = best === null ? value : Math.max(best, value);
  }
  return best === null ? 0 : score(100 * best);
}

const tokensOf = (text: string): string[] => text.split(/\s+/u);

const sortTokens = (text: string): string => tokensOf(text).sort().join(" ").trim();

function tokenSort(s1: string, s2: string, scorer: (a: string, b: string) => number): number {
  return scorer(sortTokens(s1), sortTokens(s2));
}

function tokenSet(s1: string, s2: string, scorer: (a: string, b: string) => number): number {
  const tokens1 = new Set(tokensOf(s1));
  const tokens2 = new Set(tokensOf(s2));
  const both = [...tokens1].filter((token) => tokens2.has(token));
  const only1 = [...tokens1].filter((token) => !tokens2.has(token));
  const only2 = [...tokens2].filter((token) => !tokens1.has(token));
  const sortedBoth = both.sort().join(" ").trim();
  const sorted1 = `${sortedBoth} ${only1.sort().join(" ")}`.trim();
  const sorted2 = `${sortedBoth} ${only2.sort().join(" ")}`.trim();
  return Math.max(scorer(sortedBoth, sorted1), scorer(sortedBoth, sorted2), scorer(sorted1, sorted2));
}

export const tokenSortRatio = (s1: string, s2: string): number => tokenSort(s1, s2, ratio);

export const tokenSetRatio = (s1: string, s2: string): number => tokenSet(s1, s2, ratio);

/** The best of the ratios above, weighted as the original weighs them. It reads [s1] and [s2] without case. */
export function weightedRatio(s1: string, s2: string): number {
  return weighted(s1.toLowerCase(), s2.toLowerCase());
}

function weighted(s1: string, s2: string): number {
  if (s1.length === 0 || s2.length === 0) return 0;
  const unbaseScale = 0.95;
  const base = ratio(s1, s2);
  const lengthRatio = Math.max(s1.length, s2.length) / Math.min(s1.length, s2.length);
  if (lengthRatio < 1.5)
    return score(Math.max(base, tokenSortRatio(s1, s2) * unbaseScale, tokenSetRatio(s1, s2) * unbaseScale));
  const partialScale = lengthRatio > 8 ? 0.6 : 0.9;
  return score(
    Math.max(
      base,
      partialRatio(s1, s2) * partialScale,
      tokenSort(s1, s2, partialRatio) * unbaseScale * partialScale,
      tokenSet(s1, s2, partialRatio) * unbaseScale * partialScale,
    ),
  );
}

export interface ExtractedResult<T> {
  readonly choice: T;
  readonly score: number;
}

/**
 * The [limit] choices most similar to [query], the most similar first, each with a score of at least [cutoff].
 * Choices with an equal score keep their order in [choices]. The original leaves that order to its heap.
 */
export function extractTop<T>(
  query: string,
  choices: readonly T[],
  textOf: (choice: T) => string,
  { limit, cutoff }: { readonly limit: number; readonly cutoff: number },
): ExtractedResult<T>[] {
  const lowerQuery = query.toLowerCase();
  return choices
    .map((choice) => ({ choice, score: weighted(lowerQuery, textOf(choice).toLowerCase()) }))
    .filter((result) => result.score >= cutoff)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
