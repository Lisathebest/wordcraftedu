import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const evaluationRequest = {
  sentence: "I drank a beverage in the cafeteria.",
  inputMethod: "text",
  targetWords: ["beverage", "cafeteria"],
  gradeBand: "7-9",
};

function request(body: unknown = evaluationRequest) {
  return new Request("http://localhost/api/evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function providerResponse(content: string, finishReason: string) {
  return new Response(JSON.stringify({
    choices: [{ finish_reason: finishReason, message: { content } }],
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("semantic evaluation route", () => {
  beforeEach(() => {
    vi.stubEnv("AGNES_API_KEY", "test-key");
    vi.stubEnv("AGNES_BASE_URL", "https://example.test/v1");
    vi.stubEnv("AGNES_TEXT_MODEL", "agnes-test");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("DEEPSEEK_CHINESE_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses a completion budget large enough for reasoning plus the JSON answer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(providerResponse(JSON.stringify({
      valid: true,
      confidence: 0.94,
      reason: "The sentence is clear and natural.",
      correctedSentence: evaluationRequest.sentence,
      relationshipSummary: "The beverage is consumed in the cafeteria.",
    }), "stop"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();
    const providerRequest = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    const systemPrompt = providerRequest.messages[0].content as string;

    expect(providerRequest.max_tokens).toBe(800);
    expect(systemPrompt).toContain("primary-school learner");
    expect(systemPrompt).toContain("Never use technical language");
    expect(systemPrompt).toContain("under 15 words each");
    expect(systemPrompt).toContain("valid must be true only when");
    expect(systemPrompt).toContain("subject-verb agreement");
    expect(JSON.parse(providerRequest.messages[1].content).task).toBe("Check the English sentence strictly and verify every target word is used meaningfully.");
    expect(result).toMatchObject({ valid: true, confidence: 0.94, source: "ai", provisional: false });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("retries with a larger budget when Agnes reports a truncated completion", async () => {
    const truncated = "{\"valid\":true,\"confidence\":0.9,\"reason\":\"Clear\",\"correctedSentence\":\"I drank a beverage in the cafeteria.\",\"relationshipSummary\":\"The beverage";
    const complete = JSON.stringify({
      valid: true,
      confidence: 0.9,
      reason: "The sentence is clear.",
      correctedSentence: evaluationRequest.sentence,
      relationshipSummary: "The beverage is consumed in the cafeteria.",
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(providerResponse(truncated, "length"))
      .mockResolvedValueOnce(providerResponse(complete, "stop"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();
    const firstProviderRequest = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    const secondProviderRequest = JSON.parse(fetchMock.mock.calls[1][1]?.body as string);

    expect(firstProviderRequest.max_tokens).toBe(800);
    expect(secondProviderRequest.max_tokens).toBe(1600);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ valid: true, confidence: 0.9, source: "ai", provisional: false });
  });

  it("retries when a completed Agnes response is not valid JSON", async () => {
    const complete = JSON.stringify({
      valid: true,
      confidence: 0.91,
      reason: "The sentence is correct.",
      correctedSentence: evaluationRequest.sentence,
      relationshipSummary: "The beverage is consumed in the cafeteria.",
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(providerResponse("I will check the sentence now.", "stop"))
      .mockResolvedValueOnce(providerResponse(complete, "stop"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ valid: true, confidence: 0.91, source: "ai", provisional: false });
  });

  it("rejects a sentence whenever Agnes supplies a meaningful correction", async () => {
    const fetchMock = vi.fn().mockResolvedValue(providerResponse(JSON.stringify({
      valid: true,
      confidence: 0.92,
      reason: "Change go to goes.",
      correctedSentence: "She goes to school every day.",
      relationshipSummary: "School names the place she attends.",
    }), "stop"));
    vi.stubGlobal("fetch", fetchMock);
    const grammarRequest = new Request("http://localhost/api/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...evaluationRequest, sentence: "She go to school every day.", targetWords: ["school"] }),
    });

    const response = await POST(grammarRequest);
    const result = await response.json();

    expect(result).toMatchObject({ valid: false, correctedSentence: "She goes to school every day.", source: "ai" });
  });

  it("can parse valid JSON from a secondary Agnes response field", async () => {
    const answer = JSON.stringify({
      valid: true,
      confidence: 0.9,
      reason: "The sentence is correct.",
      correctedSentence: evaluationRequest.sentence,
      relationshipSummary: "The beverage is consumed in the cafeteria.",
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: "not json", reasoning_content: answer } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ valid: true, source: "ai", provisional: false });
  });

  it("falls back to DeepSeek when Agnes is rate limited", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "deepseek-test-key");
    vi.stubEnv("DEEPSEEK_BASE_URL", "https://deepseek.example/v1");
    vi.stubEnv("DEEPSEEK_MODEL", "deepseek-test");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 }))
      .mockResolvedValueOnce(providerResponse(JSON.stringify({
        valid: true,
        confidence: 0.88,
        reason: "Both words fit the sentence.",
        correctedSentence: evaluationRequest.sentence,
        relationshipSummary: "The beverage is consumed in the cafeteria.",
      }), "stop"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();
    const fallbackRequest = JSON.parse(fetchMock.mock.calls[1][1]?.body as string);

    expect(fetchMock.mock.calls[0][0]).toBe("https://example.test/v1/chat/completions");
    expect(fetchMock.mock.calls[1][0]).toBe("https://deepseek.example/v1/chat/completions");
    expect(fallbackRequest.response_format).toEqual({ type: "json_object" });
    expect(result).toMatchObject({ valid: true, confidence: 0.88, source: "ai", provisional: false });
  });

  const blockSentence = "I am wearing shoes and cooking in the kitchen.";
  const blockRequest = {
    sentence: blockSentence,
    inputMethod: "text",
    targetWords: ["shoes", "kitchen"],
    gradeBand: "4",
    feedbackLanguage: "zh-CN",
    wordBlocks: ["kitchen", "I", "wearing", "and", "the", "am", "shoes", "cooking", "in"],
  };
  const blockAnswer = {
    valid: true,
    confidence: 0.94,
    reason: "句子清楚，也用到了两个词。",
    correctedSentence: blockSentence,
    relationshipSummary: "穿着鞋子在厨房做饭。",
  };

  it("supplies punctuation and the complete available bank to the block evaluator", async () => {
    const fetchMock = vi.fn().mockResolvedValue(providerResponse(JSON.stringify(blockAnswer), "stop"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await (await POST(request({ ...blockRequest, sentence: blockSentence.slice(0, -1).toLowerCase() }))).json();
    const providerRequest = JSON.parse(fetchMock.mock.calls[0][1].body);
    const submitted = JSON.parse(providerRequest.messages.at(-1).content);

    expect(submitted.sentence).toBe(blockSentence);
    expect(submitted.wordBlocks).toEqual(blockRequest.wordBlocks);
    expect(providerRequest.messages[1].content).toContain("duplicates are separate instances");
    expect(result).toMatchObject({ valid: true, correctedSentence: blockSentence, provisional: false });
  });

  it("rechecks a punctuation-only rejection without automatically accepting the first verdict", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(providerResponse(JSON.stringify({ ...blockAnswer, valid: false, reason: "句末需要加句号。" }), "stop"))
      .mockResolvedValueOnce(providerResponse(JSON.stringify(blockAnswer), "stop"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await (await POST(request(blockRequest))).json();
    const retry = JSON.parse(fetchMock.mock.calls[1][1].body);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(retry.messages[1].content).toContain("no meaningful correction");
    expect(result).toMatchObject({ valid: true, source: "ai" });
  });

  it("does not pass a repeatedly invalid verdict with no meaningful correction", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(providerResponse(JSON.stringify({ ...blockAnswer, valid: false, correctedSentence: "" }), "stop")));
    vi.stubGlobal("fetch", fetchMock);

    const result = await (await POST(request(blockRequest))).json();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ valid: false, correctedSentence: "", provisional: false, needsScaffoldRefresh: true });
    expect(result.reason).toContain("重新准备英文提示");
  });

  it("still rejects a wrong arrangement and gives a correction made from existing blocks", async () => {
    const fetchMock = vi.fn().mockResolvedValue(providerResponse(JSON.stringify({ ...blockAnswer, valid: false, reason: "把 in 放在 the kitchen 前。" }), "stop"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await (await POST(request({ ...blockRequest, sentence: "I am wearing shoes and cooking the kitchen in." }))).json();

    expect(result).toMatchObject({ valid: false, correctedSentence: blockSentence, source: "ai", provisional: false });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("asks to regenerate incomplete hints rather than demanding a missing block", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(providerResponse(JSON.stringify({ ...blockAnswer, valid: false, reason: "需要加入 in。" }), "stop")));
    vi.stubGlobal("fetch", fetchMock);

    const result = await (await POST(request({
      ...blockRequest,
      sentence: "I am wearing the kitchen shoes and cooking.",
      wordBlocks: blockRequest.wordBlocks.filter((word) => word !== "in"),
    }))).json();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ valid: false, correctedSentence: "", provisional: false, needsScaffoldRefresh: true });
    expect(result.reason).toBe("这组词块与检查提示不一致，请重新准备英文提示后再试。");
  });

  it("keeps missing-target checks in block mode", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await (await POST(request({ ...blockRequest, sentence: "I am wearing shoes and cooking." }))).json();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({ valid: false, source: "rules" });
    expect(result.reason).toContain("kitchen");
  });
});
