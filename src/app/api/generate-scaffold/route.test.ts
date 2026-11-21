import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

function request(body: unknown) {
  return new Request("http://localhost/api/generate-scaffold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("Chinese scaffold route", () => {
  beforeEach(() => {
    for (const name of ["AGNES_API_KEY", "DEEPSEEK_CHINESE_API_KEY", "OPENAI_API_KEY"]) vi.stubEnv(name, "");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function mockScaffold(value: Record<string, unknown>) {
    vi.stubEnv("AGNES_API_KEY", "key");
    vi.stubEnv("AGNES_BASE_URL", "https://example.test/v1");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] }), { status: 200 })));
  }

  it("returns a deterministic beginner fallback without a provider", async () => {
    vi.stubEnv("AGNES_API_KEY", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await POST(request({ chineseSentence: "我昨天看了一本书", targetWordIds: ["zh-book"], mode: "beginner" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ source: "fallback", structureId: "past", recommendedVerbForm: "read" });
  });

  it("never returns answer chunks in independent mode", async () => {
    vi.stubEnv("AGNES_API_KEY", "key");
    vi.stubEnv("AGNES_BASE_URL", "https://example.test/v1");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ verbs: ["read", "open"], recommendedVerbForm: "read", tenseHint: "使用一般现在时。", structureId: "present", conjunctions: ["and"], importantWords: [{ word: "friend", chinese: "朋友" }], chunks: ["I", "read", "the", "book."] }) } }] }), { status: 200 })));
    const response = await POST(request({ chineseSentence: "我每天看书", targetWordIds: ["zh-book"], mode: "independent" }));
    const result = await response.json();
    expect(result.source).toBe("ai");
    expect(result.chunks).toBeUndefined();
    expect(result.referenceSentence).toBeUndefined();
    expect(result.sentencePattern).toBeUndefined();
    expect(result.importantWords).toEqual([{ word: "friend", chinese: "朋友" }]);
  });

  it("accepts up to four target words", async () => {
    vi.stubEnv("AGNES_API_KEY", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await POST(request({
      chineseSentence: "我每天使用书包、铅笔、钢笔和尺子",
      targetWordIds: ["zh-schoolbag", "zh-pencil", "zh-pen", "zh-ruler"],
      mode: "beginner",
    }));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.chunks.join(" ")).toEqual(expect.stringContaining("schoolbag"));
    expect(result.chunks.join(" ")).toEqual(expect.stringContaining("pencil"));
    expect(result.chunks.join(" ")).toEqual(expect.stringContaining("pen"));
    expect(result.chunks.join(" ")).toEqual(expect.stringContaining("ruler"));
  });

  it("rejects more than four target words", async () => {
    const response = await POST(request({
      chineseSentence: "我每天学习这些词",
      targetWordIds: ["zh-book", "zh-pencil", "zh-pen", "zh-ruler", "zh-eraser"],
      mode: "beginner",
    }));
    expect(response.status).toBe(400);
  });

  it("derives the bank, pattern and verb form from the same complete sentence", async () => {
    const sentence = "I am wearing shoes and cooking in the kitchen.";
    mockScaffold({
      verbs: ["wear", "cook", "clean"], recommendedVerbForm: "wear", structureId: "progressive", tenseHint: "使用现在进行时。",
      importantWords: [{ word: "cooking", chinese: "做饭" }, { word: "in", chinese: "在……里" }, { word: "the", chinese: "这/那" }],
      referenceSentence: sentence,
      chunks: ["I", "am", "wearing", "shoes", "and", "cooking", "kitchen", "the"],
    });
    const response = await POST(request({ chineseSentence: "我穿着厨房的鞋子在做饭。", targetWordIds: ["zh-shoes", "zh-kitchen"], mode: "beginner" }));
    const result = await response.json();
    expect(result).toMatchObject({ source: "ai", recommendedVerbForm: "wearing", referenceSentence: sentence, sentencePattern: "I am ___ ___ and cooking in the ___." });
    expect(result.chunks.sort()).toEqual(sentence.split(" ").sort());
    expect(result.chunks).toContain("in");
    expect(result.chunks).toContain("kitchen.");
  });

  it("does not drop repeated words or truncate a longer coherent bank", async () => {
    const sentence = "I put the book on the desk and the pen in the box before I read the book with my friend in the classroom after lunch.";
    mockScaffold({ verbs: ["put", "read"], recommendedVerbForm: "put", structureId: "present", tenseHint: "描述平常的动作。", importantWords: [{ word: "friend", chinese: "朋友" }], referenceSentence: sentence });
    const response = await POST(request({ chineseSentence: "我把书放桌上，把钢笔放盒里，然后和朋友读书。", targetWordIds: ["zh-book", "zh-desk", "zh-pen", "zh-box"], mode: "beginner" }));
    const result = await response.json();
    expect(result.source).toBe("ai");
    expect(result.chunks.length).toBeGreaterThan(24);
    expect(result.chunks.filter((chunk: string) => chunk === "the")).toHaveLength(6);
    expect(result.chunks.sort()).toEqual(sentence.split(" ").sort());
  });

  it("falls back as a whole when an important word is missing from the reference", async () => {
    mockScaffold({ verbs: ["wear", "cook"], recommendedVerbForm: "wear", structureId: "progressive", tenseHint: "来自无效提示", importantWords: [{ word: "in", chinese: "在……里" }], referenceSentence: "I am wearing the kitchen shoes and cooking." });
    const response = await POST(request({ chineseSentence: "我穿着厨房的鞋子在做饭。", targetWordIds: ["zh-shoes", "zh-kitchen"], mode: "beginner" }));
    const result = await response.json();
    expect(result.source).toBe("fallback");
    expect(result.tenseHint).not.toBe("来自无效提示");
    expect(result.recommendedVerbForm).toBe("wearing");
    expect(result.referenceSentence).toContain("cooking in the kitchen");
    expect(result.chunks).toContain("in");
  });

  it("does not count a target substring as a complete target word", async () => {
    mockScaffold({ verbs: ["use", "hold"], recommendedVerbForm: "use", structureId: "present", tenseHint: "使用一般现在时。", importantWords: [{ word: "today", chinese: "今天" }], referenceSentence: "I use a pencil today." });
    const response = await POST(request({ chineseSentence: "我用钢笔。", targetWordIds: ["zh-pen"], mode: "beginner" }));
    expect((await response.json()).source).toBe("fallback");
  });

  it("supplies terminal punctuation omitted by the model", async () => {
    mockScaffold({ verbs: ["read", "open"], recommendedVerbForm: "read", structureId: "present", tenseHint: "使用一般现在时。", importantWords: [{ word: "today", chinese: "今天" }], referenceSentence: "I read the book today" });
    const response = await POST(request({ chineseSentence: "我今天读书。", targetWordIds: ["zh-book"], mode: "beginner" }));
    const result = await response.json();
    expect(result.source).toBe("ai");
    expect(result.referenceSentence).toBe("I read the book today.");
    expect(result.chunks).toContain("today.");
  });

  it("rejects a bank longer than the evaluator can receive instead of truncating it", async () => {
    const sentence = `I read the book ${"and I read the book ".repeat(13)}today.`;
    expect(sentence.length).toBeLessThan(500);
    expect(sentence.split(/\s+/).length).toBeGreaterThan(64);
    mockScaffold({ verbs: ["read", "open"], recommendedVerbForm: "read", structureId: "present", tenseHint: "使用一般现在时。", importantWords: [{ word: "today", chinese: "今天" }], referenceSentence: sentence });
    const response = await POST(request({ chineseSentence: "我今天读书。", targetWordIds: ["zh-book"], mode: "beginner" }));
    const result = await response.json();
    expect(result.source).toBe("fallback");
    expect(result.chunks.length).toBeLessThanOrEqual(64);
    expect(result.referenceSentence).toContain("book");
  });
});
