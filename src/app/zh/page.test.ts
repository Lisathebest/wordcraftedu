import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChineseLearningPage from "./page";

vi.mock("@/app/bingo-board", () => ({ BingoBoard: () => null }));
vi.mock("@/app/feedback-panel", () => ({ FeedbackPanel: () => null }));
vi.mock("@/app/word-image-preview", () => ({ WordImagePreview: () => null }));
vi.mock("@/data/chinese-vocabulary", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/data/chinese-vocabulary")>();
  // Keep the hand small and deterministic while exercising real vocabulary records.
  const chineseVocabulary = original.chineseVocabulary
    .filter((word) => ["shoes", "kitchen", "book", "pen"].includes(word.word))
    .map((word) => ({ ...word, level: 1 as const }));
  return { ...original, chineseVocabulary };
});

const sentenceWords = ["I", "am", "wearing", "shoes", "and", "cooking", "in", "the", "kitchen"];
const scaffold = {
  verbs: ["wear", "cook"],
  recommendedVerbForm: "wearing",
  tenseHint: "正在进行的动作，用现在进行时。",
  structureId: "progressive",
  sentencePattern: "I am ___ ___ and cooking in the ___.",
  referenceSentence: "I am wearing shoes and cooking in the kitchen.",
  conjunctions: ["and"],
  importantWords: [{ word: "in", chinese: "在……里" }],
  chunks: sentenceWords,
  source: "ai",
};
const rejected = {
  valid: false,
  confidence: 0.95,
  reason: "请把地点放在 in the 后面。",
  correctedSentence: scaffold.referenceSentence,
  relationshipSummary: "鞋子穿在脚上，在厨房做饭。",
  source: "ai",
  provisional: false,
};
const accepted = { ...rejected, valid: true, reason: "句子表达清楚，两个词都用对了。" };

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
}

function deferredResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((fulfill) => { resolve = fulfill; });
  return { promise, resolve };
}

function startPractice() {
  render(createElement(ChineseLearningPage));
  fireEvent.click(screen.getByRole("button", { name: /开始学习/ }));
  fireEvent.click(screen.getByRole("button", { name: /^shoes。/ }));
  fireEvent.click(screen.getByRole("button", { name: /^kitchen。/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "中文想法" }), {
    target: { value: "我穿着厨房的鞋子在做饭。" },
  });
}

async function prepareBlocks() {
  startPractice();
  fireEvent.click(screen.getByRole("button", { name: "帮我准备英文提示" }));
  await screen.findByLabelText("可用词块");
}

function arrange(words: string[] = sentenceWords) {
  for (const word of words) {
    fireEvent.click(within(screen.getByLabelText("可用词块")).getByRole("button", { name: word }));
  }
}

describe("Chinese beginner sentence feedback", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, "", "/zh");
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => jsonResponse(url === "/api/generate-scaffold" ? scaffold : rejected)));
  });

  it("returns to English in student mode without requiring a teacher account", () => {
    render(createElement(ChineseLearningPage));
    const englishLink = screen.getByRole("link", { name: "English" });
    const destination = new URL(englishLink.getAttribute("href")!, window.location.origin);
    expect(destination.pathname).toBe("/");
    expect(destination.searchParams.get("student")).toBe("1");
  });

  it("preserves the shared classroom when returning to English", () => {
    window.history.replaceState({}, "", "/zh?student=1&classroom=shared-classroom");
    render(createElement(ChineseLearningPage));
    const englishLink = screen.getByRole("link", { name: "English" });
    const destination = new URL(englishLink.getAttribute("href")!, window.location.origin);
    expect(destination.pathname).toBe("/");
    expect(destination.searchParams.get("student")).toBe("1");
    expect(destination.searchParams.get("classroom")).toBe("shared-classroom");
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the scaffold's sentence pattern and sends every available word block with a punctuated sentence", async () => {
    await prepareBlocks();
    expect(screen.getByText(scaffold.sentencePattern)).toBeTruthy();
    arrange();
    fireEvent.click(screen.getByRole("button", { name: "检查我的句子" }));
    await screen.findByText(rejected.reason);

    const evaluationCall = vi.mocked(fetch).mock.calls.find(([url]) => url === "/api/evaluate");
    expect(evaluationCall).toBeDefined();
    const request = JSON.parse(String(evaluationCall![1]?.body));
    expect(request).toMatchObject({
      sentence: scaffold.referenceSentence,
      targetWords: ["shoes", "kitchen"],
      feedbackLanguage: "zh-CN",
      wordBlocks: sentenceWords,
    });
  });

  it("clears an old rejection as soon as the learner removes a word block", async () => {
    await prepareBlocks();
    arrange();
    fireEvent.click(screen.getByRole("button", { name: "检查我的句子" }));
    await screen.findByText(rejected.reason);
    fireEvent.click(within(screen.getByLabelText("已排列的词块")).getByRole("button", { name: "kitchen" }));
    expect(screen.queryByText(rejected.reason)).toBeNull();
    expect(within(screen.getByLabelText("可用词块")).getByRole("button", { name: "kitchen" })).toBeTruthy();
  });

  it("clears an old rejection when the learner adds another word block", async () => {
    await prepareBlocks();
    arrange(sentenceWords.slice(0, -1));
    fireEvent.click(screen.getByRole("button", { name: "检查我的句子" }));
    await screen.findByText(rejected.reason);
    arrange(["kitchen"]);
    expect(screen.queryByText(rejected.reason)).toBeNull();
  });

  it.each(["block", "selection"])("ignores a pending successful check after the %s changes", async (change) => {
    const pending = deferredResponse();
    vi.mocked(fetch).mockImplementation(async (url) => url === "/api/generate-scaffold" ? jsonResponse(scaffold) : pending.promise);
    await prepareBlocks();
    arrange();
    fireEvent.click(screen.getByRole("button", { name: "检查我的句子" }));
    expect(screen.getByRole("button", { name: "正在检查…" })).toBeTruthy();
    if (change === "block") {
      fireEvent.click(within(screen.getByLabelText("已排列的词块")).getByRole("button", { name: "in" }));
    } else {
      fireEvent.click(screen.getByRole("button", { name: /^kitchen。/ }));
    }
    await act(async () => { pending.resolve(jsonResponse(accepted)); });
    expect(screen.queryByText(accepted.reason)).toBeNull();
    expect(screen.getByText("已学 0 / 5 个词")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^shoes。/ })).toBeTruthy();
  });

  it("ignores a pending scaffold after the Chinese idea changes", async () => {
    const pending = deferredResponse();
    vi.mocked(fetch).mockReturnValue(pending.promise);
    startPractice();
    fireEvent.click(screen.getByRole("button", { name: "帮我准备英文提示" }));
    fireEvent.change(screen.getByRole("textbox", { name: "中文想法" }), { target: { value: "我在厨房清洗鞋子。" } });
    await act(async () => { pending.resolve(jsonResponse(scaffold)); });
    expect(screen.queryByLabelText("可用词块")).toBeNull();
    expect(screen.queryByText(scaffold.sentencePattern)).toBeNull();
    await waitFor(() => expect((screen.getByRole("button", { name: "帮我准备英文提示" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("starts a fresh word bank after editing the Chinese idea", async () => {
    await prepareBlocks();
    arrange(["I", "am"]);
    fireEvent.change(screen.getByRole("textbox", { name: "中文想法" }), { target: { value: "我现在穿着鞋在厨房做饭。" } });
    expect(screen.queryByLabelText("已排列的词块")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "帮我准备英文提示" }));
    await screen.findByLabelText("可用词块");
    expect(within(screen.getByLabelText("已排列的词块")).queryAllByRole("button")).toHaveLength(0);
    expect(within(screen.getByLabelText("可用词块")).getAllByRole("button")).toHaveLength(sentenceWords.length);
  });

  it("offers fresh hints for inconsistent blocks without marking a learner correction", async () => {
    const mismatch = { ...rejected, reason: "这组词块与检查提示不一致，请重新准备英文提示后再试。", correctedSentence: "", needsScaffoldRefresh: true };
    vi.mocked(fetch).mockImplementation(async (url) => jsonResponse(url === "/api/generate-scaffold" ? scaffold : mismatch));
    await prepareBlocks();
    arrange();
    fireEvent.click(screen.getByRole("button", { name: "检查我的句子" }));
    await screen.findByText("请重新准备词块");
    expect(screen.queryByText("再改一点点")).toBeNull();
    expect(screen.getByText("已学 0 / 5 个词")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重新准备英文提示" }));
    await screen.findByLabelText("可用词块");
    expect(screen.queryByText(mismatch.reason)).toBeNull();
    expect(within(screen.getByLabelText("已排列的词块")).queryAllByRole("button")).toHaveLength(0);
    expect(within(screen.getByLabelText("可用词块")).getAllByRole("button")).toHaveLength(sentenceWords.length);
  });

  it("locks the accepted attempt until the next exercise is ready", async () => {
    vi.mocked(fetch).mockImplementation(async (url) => jsonResponse(url === "/api/generate-scaffold" ? scaffold : accepted));
    await prepareBlocks();
    arrange();
    vi.useFakeTimers();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "检查我的句子" })); });
    expect(screen.getByText(accepted.reason)).toBeTruthy();
    expect(screen.getByText("已学 2 / 5 个词")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "中文想法" }) as HTMLTextAreaElement).disabled).toBe(true);
    expect(within(screen.getByLabelText("已排列的词块")).getAllByRole("button").every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    await act(async () => { vi.runOnlyPendingTimers(); });
    expect(screen.queryByText(accepted.reason)).toBeNull();
    expect(screen.queryByLabelText("已排列的词块")).toBeNull();
    expect((screen.getByRole("textbox", { name: "中文想法" }) as HTMLTextAreaElement).disabled).toBe(false);
    expect(screen.getByText("已学 2 / 5 个词")).toBeTruthy();
  });
});
