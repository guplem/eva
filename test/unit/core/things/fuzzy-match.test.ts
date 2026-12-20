import { describe, expect, test } from "bun:test";
import {
  extractTop,
  partialRatio,
  ratio,
  tokenSetRatio,
  tokenSortRatio,
  weightedRatio,
} from "../../../../src/core/things/fuzzy-match.ts";

// The expected scores come from the tests of the Dart `fuzzywuzzy` 1.1.6 package, which the original app uses.
describe("the scores of the original's fuzzy matcher", () => {
  test("ratio", () => {
    expect(ratio("mysmilarstring", "myawfullysimilarstirng")).toBe(72);
    expect(ratio("mysmilarstring", "mysimilarstring")).toBe(97);
  });

  test("partial ratio", () => {
    expect(partialRatio("similar", "somewhresimlrbetweenthisstring")).toBe(71);
  });

  test("token sort and token set ratio", () => {
    expect(tokenSortRatio("order words out of", "words out of order")).toBe(100);
    expect(tokenSetRatio("order words out of", "words out of order")).toBe(100);
  });

  test("weighted ratio", () => {
    expect(
      weightedRatio(
        "The quick brown fox jimps ofver the small lazy dog",
        "the quick brown fox jumps over the small lazy dog",
      ),
    ).toBe(97);
  });

  test("extract top keeps the best choices above the cutoff, the most similar first", () => {
    const choices = ["google", "bing", "facebook", "linkedin", "twitter", "googleplus", "bingnews", "plexoogl"];
    const result = extractTop("goolge", choices, (choice) => choice, { limit: 4, cutoff: 50 });
    expect(result.map(({ choice, score }) => [choice, score])).toEqual([
      ["google", 83],
      ["googleplus", 75],
    ]);
    const all = extractTop("goolge", choices, (choice) => choice, { limit: 8, cutoff: 10 });
    expect(all.map(({ score }) => score)).toEqual([83, 75, 43, 29, 29, 29, 23, 15]);
  });

  test("an empty text scores 0", () => {
    expect(weightedRatio("", "milk")).toBe(0);
    expect(weightedRatio("milk", "")).toBe(0);
  });
});
