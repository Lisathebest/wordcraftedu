import { describe, expect, it } from "vitest";
import { canBuildFromWordBlocks, evaluateFast, formatWordBlockSentence } from "@/lib/evaluation";

const baseRequest = {
  inputMethod: "text" as const,
  targetWords: ["beverage"],
  gradeBand: "7-9" as const,
};

describe("fast sentence evaluation", () => {
  it("accepts a structured sentence locally without a provisional result", () => {
    expect(evaluateFast({ ...baseRequest, sentence: "I drink a cold beverage." })).toMatchObject({
      valid: true,
      source: "rules",
      provisional: false,
    });
  });

  it("still rejects missing target words and obvious fragments", () => {
    expect(evaluateFast({ ...baseRequest, sentence: "I drink water." })).toMatchObject({ valid: false, source: "rules" });
    expect(evaluateFast({ ...baseRequest, sentence: "cold beverage" })).toMatchObject({ valid: false, source: "rules" });
  });
});

describe("word-block evaluation constraints", () => {
  it("supplies final punctuation without changing word order or internal punctuation", () => {
    expect(formatWordBlockSentence(" i am wearing shoes and cooking in the kitchen ")).toBe("I am wearing shoes and cooking in the kitchen.");
    expect(formatWordBlockSentence("Can I see the duck ?")).toBe("Can I see the duck?");
    expect(formatWordBlockSentence("   ")).toBe("");
  });

  it("allows an arrangement using the supplied blocks and optional unused hints", () => {
    expect(canBuildFromWordBlocks("I am wearing shoes and cooking in the kitchen.", ["kitchen", "I", "wearing", "and", "the", "am", "shoes", "cooking", "in", "now"])).toBe(true);
    expect(canBuildFromWordBlocks("I am wearing shoes and cooking in the kitchen.", ["kitchen", "I", "wearing", "and", "the", "am", "shoes", "cooking"])).toBe(false);
  });

  it("requires a separate instance for each repeated word", () => {
    expect(canBuildFromWordBlocks("I see the duck and the flower.", ["I", "see", "the", "duck", "and", "flower"])).toBe(false);
    expect(canBuildFromWordBlocks("I see the duck and the flower.", ["I", "see", "the", "duck", "and", "the", "flower"])).toBe(true);
  });

  it("keeps multiword chunks intact and explores overlapping phrase choices", () => {
    expect(canBuildFromWordBlocks("I see a duck in the room.", ["I", "see", "a duck", "in the", "room"])).toBe(true);
    expect(canBuildFromWordBlocks("I see the duck in a room.", ["I", "see", "a duck", "in the", "room"])).toBe(false);
    expect(canBuildFromWordBlocks("I see the duck.", ["I", "I see", "the duck"])).toBe(true);
  });
});
