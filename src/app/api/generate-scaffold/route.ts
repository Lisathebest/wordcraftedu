import { NextResponse } from "next/server";
import { beginnerScaffold, buildFallbackScaffold, isKnownStructure, scaffoldContainsPhrase, verbForTense } from "@/lib/chinese-scaffold";
import { chineseVocabularyById } from "@/data/chinese-vocabulary";
import { containsWord } from "@/lib/evaluation";
import type { ChinesePracticeMode, ScaffoldResponse, ScaffoldWordHint } from "@/types/chinese-learning";

export const runtime = "nodejs";

type Provider = { apiKey: string; baseUrl: string; model: string; jsonMode: boolean };

function providers(): Provider[] {
  const values: Array<Provider | null> = [
    process.env.DEEPSEEK_CHINESE_API_KEY?.trim() ? { apiKey: process.env.DEEPSEEK_CHINESE_API_KEY.trim(), baseUrl: process.env.DEEPSEEK_CHINESE_BASE_URL || process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com", model: process.env.DEEPSEEK_CHINESE_MODEL || process.env.DEEPSEEK_MODEL || "deepseek-chat", jsonMode: true } : null,
    process.env.AGNES_API_KEY?.trim() ? { apiKey: process.env.AGNES_API_KEY.trim(), baseUrl: process.env.AGNES_BASE_URL || "https://apihub.agnes-ai.com/v1", model: process.env.AGNES_TEXT_MODEL || "agnes-2.0-flash", jsonMode: false } : null,
    process.env.OPENAI_API_KEY?.trim() ? { apiKey: process.env.OPENAI_API_KEY.trim(), baseUrl: "https://api.openai.com/v1", model: process.env.OPENAI_MODEL || "gpt-4.1-mini", jsonMode: true } : null,
  ];
  return values.filter((value): value is Provider => value !== null);
}

function readJson(content: unknown) {
  if (typeof content !== "string") return null;
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try { return JSON.parse(cleaned) as Partial<ScaffoldResponse>; } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try { return JSON.parse(cleaned.slice(start, end + 1)) as Partial<ScaffoldResponse>; } catch { return null; }
  }
}

function cleanImportantWords(value: unknown, fallback: ScaffoldWordHint[], targetWords: string[]) {
  if (!Array.isArray(value)) return fallback;
  const targetSet = new Set(targetWords.map((word) => word.toLowerCase()));
  const hints = value.map((item): ScaffoldWordHint | null => {
    if (typeof item === "string") {
      const word = item.trim().slice(0, 40);
      return word ? { word, chinese: "" } : null;
    }
    if (!item || typeof item !== "object") return null;
    const record = item as { word?: unknown; chinese?: unknown };
    const word = typeof record.word === "string" ? record.word.trim().slice(0, 40) : "";
    if (!word) return null;
    return { word, chinese: typeof record.chinese === "string" ? record.chinese.trim().slice(0, 24) : "" };
  }).filter((item): item is ScaffoldWordHint => item !== null).filter((item) => !targetSet.has(item.word.toLowerCase()));
  const unique = hints.filter((hint, index, all) => all.findIndex((item) => item.word.toLowerCase() === hint.word.toLowerCase()) === index);
  return unique.length ? unique.slice(0, 5) : fallback;
}

function cleanAiResult(value: Partial<ScaffoldResponse>, fallback: ScaffoldResponse, mode: ChinesePracticeMode, targetWords: string[]): ScaffoldResponse | null {
  if (!Array.isArray(value.verbs) || typeof value.recommendedVerbForm !== "string" || typeof value.tenseHint !== "string" || typeof value.structureId !== "string" || !isKnownStructure(value.structureId)) return null;
  const verbs = value.verbs.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim().slice(0, 40)).slice(0, 3);
  const conjunctions = Array.isArray(value.conjunctions) ? value.conjunctions.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 3) : fallback.conjunctions;
  const importantWords = cleanImportantWords(value.importantWords, fallback.importantWords, targetWords);
  if (!verbs.length) return null;
  let beginner: ReturnType<typeof beginnerScaffold> | undefined;
  let recommendedVerbForm = value.recommendedVerbForm.trim().slice(0, 60);
  let structureId = value.structureId;
  let tenseHint = value.tenseHint.trim().slice(0, 120);
  if (mode === "beginner") {
    // One complete sentence owns the bank, pattern and verb form. Independent
    // model-generated chunk arrays used to omit prepositions and repeated words.
    const sentence = typeof value.referenceSentence === "string" ? value.referenceSentence.trim() : "";
    if (!sentence || sentence.length > 500 || /[^\x20-\x7e\s’]/.test(sentence)
      || sentence.split(/\s+/).length < 4 || sentence.split(/\s+/).length > 64
      || !targetWords.every((word) => containsWord(sentence, word))) return null;
    const verbForms = [...new Set(verbs.flatMap((verb) => [verb, verbForTense(verb, "past"), verbForTense(verb, "progressive")]))];
    const actualForms = [...verbForms, recommendedVerbForm].filter((form) => form && scaffoldContainsPhrase(sentence, form));
    actualForms.sort((left, right) => sentence.toLowerCase().indexOf(left.toLowerCase()) - sentence.toLowerCase().indexOf(right.toLowerCase()) || right.length - left.length);
    if (!actualForms.length) return null;
    recommendedVerbForm = actualForms[0];
    const isProgressive = /\b(?:am|is|are)\s+\w+ing\b/i.test(sentence);
    if (structureId === "progressive" && !isProgressive) return null;
    if (isProgressive) {
      structureId = "progressive";
      tenseHint = "表示正在进行的动作，用 am/is/are 加动词的 ing 形式。";
    }
    // Missing hints signal an inconsistent provider response. Fall back as a
    // whole, rather than combining AI guidance with an unrelated fallback bank.
    if (importantWords.some(({ word }) => !scaffoldContainsPhrase(sentence, word))) return null;
    beginner = beginnerScaffold(sentence, targetWords, [recommendedVerbForm]);
  }
  return {
    verbs,
    recommendedVerbForm,
    tenseHint,
    structureId,
    conjunctions,
    importantWords,
    ...beginner,
    source: "ai",
  };
}

async function askProvider(provider: Provider, chineseSentence: string, targets: Array<{ word: string; chinese: string; verbs: string[] }>, mode: ChinesePracticeMode, fallback: ScaffoldResponse) {
  const response = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${provider.apiKey}` },
    // The deterministic Reference Sheet fallback should arrive quickly for a
    // learner even when an external evaluator is unavailable.
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      model: provider.model,
      temperature: 0.15,
      max_tokens: 700,
      ...(provider.jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: "你为中国小学四年级学生提供英文组句支架。只返回 JSON：verbs(string[2-3])、recommendedVerbForm(string)、tenseHint(简短中文)、structureId(string)、conjunctions(string[])、importantWords({word:string,chinese:string}[])。入门 beginner 模式额外返回 referenceSentence(string)，是一个自然、简单、语法正确、包含全部目标词和必要关系词、带末尾标点的完整英文句子。系统会从此句自动生成词块，不要另写 chunks。recommendedVerbForm 必须是 referenceSentence 中实际使用的动词形式，例如正在穿鞋推荐 wearing，不能推荐 wear。importantWords 提取 2-5 个表达中文想法的简单词，不要重复目标词；入门模式必须全部实际出现在 referenceSentence 中，必要介词、冠词及重复词也必须完整保留。structureId 只能是 have, like, this-is, is, can-see, use-to, there-is, present, past, progressive，时态必须与句子一致。中文表达别扭时优先表达合理意思，例如“穿着厨房的鞋子在做饭”可写 I am wearing shoes and cooking in the kitchen.，不要写穿着厨房。中文“花在鸭子头上”要写 on the duck's head，不能只写 on the duck。不要解释语法术语；进阶 independent 模式只给词和提示，禁止返回 referenceSentence、sentencePattern、chunks 或完整答案。" },
        { role: "user", content: JSON.stringify({ chineseSentence, targets, mode, safeFallback: fallback }) },
      ],
    }),
  });
  if (!response.ok) throw new Error(`provider ${response.status}`);
  const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
  return readJson(payload.choices?.[0]?.message?.content);
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "请求格式不正确。" }, { status: 400 }); }
  const input = body as { chineseSentence?: unknown; targetWordIds?: unknown; mode?: unknown };
  const chineseSentence = typeof input.chineseSentence === "string" ? input.chineseSentence.trim().slice(0, 180) : "";
  const mode: ChinesePracticeMode = input.mode === "independent" ? "independent" : "beginner";
  const rawIds = Array.isArray(input.targetWordIds) ? input.targetWordIds.filter((id): id is string => typeof id === "string") : [];
  const ids = rawIds.slice(0, 4);
  const targets = ids.map((id) => chineseVocabularyById[id]).filter(Boolean);
  if (!chineseSentence) return NextResponse.json({ error: "请先写下你想表达的中文句子。" }, { status: 400 });
  if (rawIds.length > 4 || !targets.length || targets.length !== ids.length) return NextResponse.json({ error: "请选择一到四个词卡。" }, { status: 400 });

  const fallback = buildFallbackScaffold(chineseSentence, ids, mode);
  for (const provider of providers()) {
    try {
      const raw = await askProvider(provider, chineseSentence, targets.map(({ word, chinese, verbs }) => ({ word, chinese, verbs })), mode, fallback);
      const result = raw && cleanAiResult(raw, fallback, mode, targets.map((target) => target.word));
      if (result) return NextResponse.json(result);
    } catch (error) {
      console.error("Chinese scaffold provider failed", error instanceof Error ? error.message : "Unknown error");
    }
  }
  return NextResponse.json(fallback);
}
