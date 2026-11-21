import { describe, expect, it } from "vitest";
import { chineseVocabulary } from "@/data/chinese-vocabulary";
import { assembleScaffoldChunks, beginnerScaffold, buildFallbackScaffold, detectChineseTense, verbForTense } from "@/lib/chinese-scaffold";

describe("Chinese learning data", () => {
  it("contains the planned number of minimal vocabulary records", () => {
    expect(chineseVocabulary.filter((word) => word.level === 1)).toHaveLength(45);
    expect(chineseVocabulary.filter((word) => word.level === 2)).toHaveLength(30);
    expect(chineseVocabulary.filter((word) => word.level === 3)).toHaveLength(30);
    expect(Object.keys(chineseVocabulary[0]).sort()).toEqual(["chinese", "id", "image", "level", "verbs", "word"]);
  });

  it("detects the three supported tense cues", () => {
    expect(detectChineseTense("我昨天看了一本书")).toBe("past");
    expect(detectChineseTense("我正在看书")).toBe("progressive");
    expect(detectChineseTense("我每天看书")).toBe("present");
    expect(detectChineseTense("我穿着厨房的鞋子在做饭。")).toBe("progressive");
    expect(verbForTense("take", "past")).toBe("took");
    expect(verbForTense("use", "progressive")).toBe("using");
  });

  it("only returns chunks for beginner mode", () => {
    const beginner = buildFallbackScaffold("我昨天看了一本书", ["zh-book"], "beginner");
    const independent = buildFallbackScaffold("我每天看书", ["zh-book"], "independent");
    expect(beginner).toMatchObject({ structureId: "past", recommendedVerbForm: "read" });
    expect(beginner.chunks?.join(" ")).toContain("book");
    expect(independent.chunks).toBeUndefined();
    expect(independent.referenceSentence).toBeUndefined();
    expect(independent.sentencePattern).toBeUndefined();
  });

  it("keeps all four selected words in the beginner scaffold", () => {
    const scaffold = buildFallbackScaffold("我每天使用书包、铅笔、钢笔和尺子", ["zh-schoolbag", "zh-pencil", "zh-pen", "zh-ruler"], "beginner");
    const sentence = scaffold.chunks?.join(" ").toLowerCase() || "";
    expect(sentence).toContain("schoolbag");
    expect(sentence).toContain("pencil");
    expect(sentence).toContain("pen");
    expect(sentence).toContain("ruler");
  });

  it("turns simple Chinese details into useful fallback words", () => {
    const scaffold = buildFallbackScaffold("我每天和朋友在公园看书", ["zh-book"], "independent");
    expect(scaffold.importantWords).toEqual(expect.arrayContaining([
      { word: "friend", chinese: "朋友" },
      { word: "park", chinese: "公园" },
      { word: "every day", chinese: "每天" },
    ]));
  });

  it("keeps necessary relationship words in the draggable sentence", () => {
    const scaffold = buildFallbackScaffold("打开门后看到这朵花别在鸭子头上真好看", ["zh-door", "zh-flower", "zh-duck"], "beginner");
    const sentence = scaffold.chunks?.join(" ").toLowerCase() || "";
    expect(sentence).toContain("after");
    expect(sentence).toContain("pretty");
    expect(sentence).toContain("duck's");
    expect(sentence).toContain("head");
  });

  it("keeps the shoes and kitchen actions compatible in the fallback", () => {
    const scaffold = buildFallbackScaffold("我穿着厨房的鞋子在做饭。", ["zh-shoes", "zh-kitchen"], "beginner");
    expect(scaffold.referenceSentence).toBe("I am wearing the shoes and cooking in the kitchen now.");
    expect(scaffold).toMatchObject({ structureId: "progressive", recommendedVerbForm: "wearing" });
    expect(scaffold.chunks).toContain("in");
    expect(scaffold.chunks?.filter((chunk) => chunk === "the")).toHaveLength(2);
    expect(scaffold.sentencePattern).toBe("I am ___ the ___ and cooking in the ___ now.");
    expect(scaffold.importantWords).toContainEqual({ word: "in", chinese: "在……里" });
  });

  it("keeps extra selected targets when a visual fallback cannot include them", () => {
    const scaffold = buildFallbackScaffold("开门后我拿着书，看见花在鸭子头上。", ["zh-door", "zh-flower", "zh-duck", "zh-book"], "beginner");
    for (const word of ["door", "flower", "duck", "book"]) {
      expect(scaffold.referenceSentence).toMatch(new RegExp(`\\b${word}\\b`));
    }
  });

  it("preserves repeated words and punctuation from the source sentence", () => {
    const sentence = "I put the book on the desk and the pen in the box.";
    const scaffold = beginnerScaffold(sentence, ["book", "desk", "pen", "box"], ["put"]);
    expect(scaffold.chunks.filter((chunk) => chunk === "the")).toHaveLength(4);
    expect([...scaffold.chunks].sort()).toEqual(sentence.split(" ").sort());
    expect(scaffold.sentencePattern).toBe("I ___ the ___ on the ___ and the ___ in the ___.");
  });

  it("assembles blocks with normalized punctuation and supplies a missing full stop", () => {
    expect(assembleScaffoldChunks(["I", "am", "wearing", "shoes", "and", "cooking", "in", "the", "kitchen"])).toBe("I am wearing shoes and cooking in the kitchen.");
    expect(assembleScaffoldChunks(["After", "lunch", ",", "I", "read", "a", "book", "."])).toBe("After lunch, I read a book.");
    expect(assembleScaffoldChunks(["Can", "I", "read", "this", "book?"])).toBe("Can I read this book?");
    expect(assembleScaffoldChunks([])).toBe("");
  });
});
