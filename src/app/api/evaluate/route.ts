import { NextResponse } from "next/server";
import { canBuildFromWordBlocks, evaluateRules, formatWordBlockSentence, normalizeSentence, rulesFallback } from "@/lib/evaluation";
import type { EvaluationRequest, EvaluationResult } from "@/types/game";

export const runtime = "nodejs";

type ChatPayload = {
  choices?: Array<{
    finish_reason?: unknown;
    message?: { content?: unknown; reasoning_content?: unknown };
    text?: unknown;
  }>;
  output_text?: unknown;
};

type ProviderEvaluation = Pick<EvaluationResult, "valid" | "confidence" | "reason" | "correctedSentence" | "relationshipSummary">;
type ProviderName = "agnes" | "deepseek" | "openai";
type EvaluatorProvider = {
  name: ProviderName;
  apiKey: string;
  baseUrl: string;
  model: string;
  supportsJsonMode: boolean;
};
type ProviderFailure = Error & { receivedAnswer: boolean; inconsistentWordBlocks?: boolean };

const COMPLETION_TOKEN_BUDGETS = [800, 1600] as const;

function asRequest(input: unknown): EvaluationRequest {
  const value = input && typeof input === "object" ? input as Partial<EvaluationRequest> : {};
  const wordBlocks = Array.isArray(value.wordBlocks)
    ? value.wordBlocks.filter((block): block is string => typeof block === "string" && Boolean(block.trim())).slice(0, 64).map((block) => block.trim().slice(0, 160))
    : [];
  const sentence = typeof value.sentence === "string" ? value.sentence : "";
  return {
    sentence: wordBlocks.length ? formatWordBlockSentence(sentence) : sentence,
    inputMethod: value.inputMethod === "voice" ? "voice" : "text",
    targetWords: Array.isArray(value.targetWords) ? value.targetWords.filter((word): word is string => typeof word === "string") : [],
    gradeBand: value.gradeBand === "4" ? "4" : value.gradeBand === "7-9" ? "7-9" : "5-6",
    feedbackLanguage: value.feedbackLanguage === "zh-CN" ? "zh-CN" : "en",
    ...(wordBlocks.length ? { wordBlocks } : {}),
  };
}

function localizeRuleResult(result: EvaluationResult, input: EvaluationRequest): EvaluationResult {
  if (input.feedbackLanguage !== "zh-CN") return result;
  const missing = input.targetWords.filter((target) => !normalizeSentence(input.sentence).includes(normalizeSentence(target)));
  const reason = missing.length
    ? `句子里还需要用到 ${missing.join(" 和 ")}。`
    : normalizeSentence(input.sentence).split(" ").filter(Boolean).length < 4
      ? "再补充一些内容，让它成为完整的英文句子。"
      : result.valid
        ? "句子结构清楚，也用到了所选单词。"
        : "句子还需要一个清楚的动作或状态。";
  return { ...result, reason, relationshipSummary: result.relationshipSummary ? "你已经把目标词放进同一个意思完整的句子里。" : "" };
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (typeof part === "string") return part;
    if (part && typeof part === "object") {
      const value = part as { text?: unknown; content?: unknown };
      return typeof value.text === "string" ? value.text : typeof value.content === "string" ? value.content : "";
    }
    return "";
  }).join("");
}

function extractAnswers(payload: ChatPayload): string[] {
  const choice = payload.choices?.[0];
  return [
    contentToText(choice?.message?.content),
    contentToText(choice?.text),
    contentToText(payload.output_text),
    contentToText(choice?.message?.reasoning_content),
  ].map((answer) => answer.trim()).filter((answer, index, answers) => Boolean(answer) && answers.indexOf(answer) === index);
}

function wasTruncated(payload: ChatPayload) {
  return payload.choices?.[0]?.finish_reason === "length";
}

function parseJsonAnswer(raw: string): Partial<EvaluationResult> {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try { return JSON.parse(cleaned) as Partial<EvaluationResult>; } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("AI evaluator returned unreadable JSON");
    return JSON.parse(cleaned.slice(start, end + 1)) as Partial<EvaluationResult>;
  }
}

function isCompleteAnswer(value: Partial<EvaluationResult>): value is ProviderEvaluation {
  return typeof value.valid === "boolean"
    && typeof value.confidence === "number"
    && Number.isFinite(value.confidence)
    && typeof value.reason === "string"
    && typeof value.correctedSentence === "string"
    && typeof value.relationshipSummary === "string";
}

function parseAnyAnswer(answers: string[]): ProviderEvaluation | null {
  for (const answer of answers) {
    try {
      const parsed = parseJsonAnswer(answer);
      if (isCompleteAnswer(parsed)) return parsed;
    } catch { /* Try the next response field or retry the provider. */ }
  }
  return null;
}

function configuredProviders(input: EvaluationRequest): EvaluatorProvider[] {
  const chineseFeedback = input.feedbackLanguage === "zh-CN";
  const agnesApiKey = process.env.AGNES_API_KEY?.trim();
  // Keep Chinese traffic on its own DeepSeek key so usage can be measured
  // separately from the English game. Never fall back to the shared key.
  const deepSeekApiKey = (chineseFeedback ? process.env.DEEPSEEK_CHINESE_API_KEY : process.env.DEEPSEEK_API_KEY)?.trim();
  const openAiApiKey = process.env.OPENAI_API_KEY?.trim();
  const agnesProvider = agnesApiKey ? {
      name: "agnes",
      apiKey: agnesApiKey,
      baseUrl: process.env.AGNES_BASE_URL || "https://apihub.agnes-ai.com/v1",
      model: process.env.AGNES_TEXT_MODEL || "agnes-2.0-flash",
      supportsJsonMode: false,
    } satisfies EvaluatorProvider : null;
  const deepSeekProvider = deepSeekApiKey ? {
      name: "deepseek",
      apiKey: deepSeekApiKey,
      baseUrl: chineseFeedback
        ? process.env.DEEPSEEK_CHINESE_BASE_URL || process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com"
        : process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
      model: chineseFeedback
        ? process.env.DEEPSEEK_CHINESE_MODEL || process.env.DEEPSEEK_MODEL || "deepseek-chat"
        : process.env.DEEPSEEK_MODEL || "deepseek-chat",
      supportsJsonMode: true,
    } satisfies EvaluatorProvider : null;
  const openAiProvider = openAiApiKey ? {
      name: "openai",
      apiKey: openAiApiKey,
      baseUrl: "https://api.openai.com/v1",
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      supportsJsonMode: true,
    } satisfies EvaluatorProvider : null;
  const providers: Array<EvaluatorProvider | null> = chineseFeedback
    ? [deepSeekProvider, agnesProvider, openAiProvider]
    : [agnesProvider, deepSeekProvider, openAiProvider];
  return providers.filter((provider): provider is EvaluatorProvider => provider !== null);
}

function providerFailure(message: string, receivedAnswer: boolean, inconsistentWordBlocks = false): ProviderFailure {
  const error = new Error(message) as ProviderFailure;
  error.receivedAnswer = receivedAnswer;
  error.inconsistentWordBlocks = inconsistentWordBlocks;
  return error;
}

function errorHadAnswer(error: unknown) {
  return Boolean(error && typeof error === "object" && (error as { receivedAnswer?: unknown }).receivedAnswer === true);
}

async function evaluateWithProvider(input: EvaluationRequest, provider: EvaluatorProvider): Promise<ProviderEvaluation> {
  let receivedAnswer = false;
  let wordBlockIssue = "";
  for (const [attempt, maxTokens] of COMPLETION_TOKEN_BUDGETS.entries()) {
    let response: Response;
    try {
      response = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${provider.apiKey}` },
        signal: AbortSignal.timeout(input.gradeBand === "4" ? 8000 : 30000),
        body: JSON.stringify({
          model: provider.model,
          temperature: 0.1,
          max_tokens: maxTokens,
          // Agnes 2.0 Flash rejects the top-level response_format parameter.
          // The strict system instruction plus tolerant parsing below keeps the
          // same JSON contract without spending a request on a 400 response.
          ...(provider.supportsJsonMode ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: `You check an English vocabulary-game sentence for grades 4-9. Return only one compact JSON object with exactly these fields: valid (boolean), confidence (number from 0 to 1), reason (one short supportive sentence), correctedSentence (string), and relationshipSummary (one short sentence explaining how the target words relate). valid must be true only when the sentence is complete, every target word makes sense, and the English has no word-form, subject-verb agreement, tense, article, preposition, pronoun, modal-verb, singular/plural, spelling, or sentence-structure error. Ignore only capitalization and missing final punctuation. For an invalid sentence, set valid to false, identify the most useful change in plain language, and provide a minimally corrected sentence. For a valid sentence, correctedSentence must exactly equal the submitted sentence. Write directly to a primary-school learner in friendly, everyday English. Keep reason and relationshipSummary under 15 words each. Never use technical language; avoid terms such as semantic, syntax, or morphology. ${input.feedbackLanguage === "zh-CN" ? "Write reason and relationshipSummary in concise Simplified Chinese, while correctedSentence stays in English." : "Write reason and relationshipSummary in English."} Do not include markdown, commentary, or reasoning outside the JSON object.` },
            ...(input.wordBlocks ? [{ role: "system", content: `This learner can only arrange the supplied wordBlocks. Every array entry is one available block; duplicates are separate instances, and words inside a phrase block cannot be split or changed. Unused blocks are allowed. Judge the submitted English sentence, not a hidden reference answer. Still reject wrong word order, missing target words, and grammar or meaning errors. Capitalization and final punctuation are supplied by the app and must never cause rejection. Any minimally corrected sentence must be buildable from these block instances; do not require extra words or extra copies of a block. If no correction is possible with the supplied blocks, explain that the word hints need to be regenerated, rather than blaming the learner. ${wordBlockIssue ? `Your previous response was inconsistent: ${wordBlockIssue} Check again and return a consistent JSON verdict.` : ""}` }] : []),
            { role: "user", content: JSON.stringify({ ...input, task: "Check the English sentence strictly and verify every target word is used meaningfully." }) },
          ],
        }),
      });
    } catch (error) {
      throw providerFailure(error instanceof Error ? error.message : "AI evaluator request failed", receivedAnswer, Boolean(wordBlockIssue));
    }

    if (!response.ok) throw providerFailure(`AI evaluator returned ${response.status}`, receivedAnswer, Boolean(wordBlockIssue));

    let payload: ChatPayload;
    try {
      payload = await response.json() as ChatPayload;
    } catch {
      throw providerFailure("AI evaluator returned invalid JSON", receivedAnswer, Boolean(wordBlockIssue));
    }
    const answers = extractAnswers(payload);
    if (answers.length) receivedAnswer = true;

    if (wasTruncated(payload) && attempt < COMPLETION_TOKEN_BUDGETS.length - 1) continue;
    if (!answers.length && attempt >= COMPLETION_TOKEN_BUDGETS.length - 1) throw providerFailure("AI evaluator returned no content", receivedAnswer, Boolean(wordBlockIssue));
    if (wasTruncated(payload) && attempt >= COMPLETION_TOKEN_BUDGETS.length - 1) throw providerFailure("AI evaluator response was truncated", receivedAnswer, Boolean(wordBlockIssue));
    const parsed = parseAnyAnswer(answers);
    if (parsed) {
      if (input.wordBlocks) {
        const correction = parsed.correctedSentence.trim();
        if (!parsed.valid && (!correction || normalizeSentence(correction) === normalizeSentence(input.sentence))) {
          wordBlockIssue = "The invalid verdict has no meaningful correction. Ignore capitalization and final punctuation; if there is an actual grammar or meaning error, provide a corrected arrangement.";
        } else if (correction && !canBuildFromWordBlocks(correction, input.wordBlocks)) {
          wordBlockIssue = "The proposed correction cannot be assembled from the supplied wordBlocks. Preserve phrase blocks and use each available instance at most once.";
        } else {
          return parsed;
        }
        if (attempt < COMPLETION_TOKEN_BUDGETS.length - 1) continue;
        throw providerFailure("AI correction conflicts with available word blocks", receivedAnswer, true);
      }
      return parsed;
    }
    if (attempt >= COMPLETION_TOKEN_BUDGETS.length - 1) throw providerFailure("AI evaluator returned unreadable or incomplete JSON", receivedAnswer, Boolean(wordBlockIssue));
  }
  throw providerFailure("AI evaluator returned no result", receivedAnswer);
}

function toEvaluationResult(parsed: ProviderEvaluation, input: EvaluationRequest): EvaluationResult {
  const correctedSentence = parsed.correctedSentence.trim() || input.sentence.trim();
  const correctionChangesMeaningfulText = normalizeSentence(correctedSentence) !== normalizeSentence(input.sentence);
  const result: EvaluationResult = {
    // A correction is direct evidence of a language error, even if the model
    // accidentally labels an understandable sentence as valid.
    valid: parsed.valid === true && !correctionChangesMeaningfulText,
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.5)),
    reason: typeof parsed.reason === "string" ? parsed.reason : input.feedbackLanguage === "zh-CN" ? "已经检查了你的句子。" : "The evaluator checked your sentence.",
    correctedSentence,
    relationshipSummary: typeof parsed.relationshipSummary === "string" ? parsed.relationshipSummary : input.feedbackLanguage === "zh-CN" ? "已经一起检查了目标词。" : "The target words were considered together.",
    source: "ai", provisional: false,
  };
  // Low-confidence results remain playable but are clearly marked as provisional.
  result.provisional = result.confidence < 0.7;
  return result;
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const input = asRequest(body);
  const rules = evaluateRules(input);
  if (rules) return NextResponse.json(localizeRuleResult(rules, input));
  // Agnes is primary; any configured fallback is tried when it is rate-limited,
  // unavailable, or returns an answer that cannot be parsed.
  const providers = configuredProviders(input);
  if (!providers.length) return NextResponse.json(localizeRuleResult(rulesFallback(input), input));

  const started = Date.now();
  let receivedAnswer = false;
  let inconsistentWordBlocks = false;
  for (const provider of providers) {
    try {
      const parsed = await evaluateWithProvider(input, provider);
      return NextResponse.json(toEvaluationResult(parsed, input), { headers: { "Server-Timing": `evaluation;dur=${Date.now() - started}` } });
    } catch (error) {
      const providerReceivedAnswer = errorHadAnswer(error);
      receivedAnswer ||= providerReceivedAnswer;
      inconsistentWordBlocks ||= Boolean(error && typeof error === "object" && (error as ProviderFailure).inconsistentWordBlocks);
      console.error("Semantic evaluator provider failed", {
        provider: provider.name,
        model: provider.model,
        receivedAnswer: providerReceivedAnswer,
        error: error instanceof Error ? error.message : "Unknown evaluator error",
      });
    }
  }

  if (inconsistentWordBlocks) {
    return NextResponse.json({
      valid: false,
      confidence: 1,
      reason: input.feedbackLanguage === "zh-CN"
        ? "这组词块与检查提示不一致，请重新准备英文提示后再试。"
        : "These blocks and the feedback do not match. Please generate new word hints and try again.",
      correctedSentence: "",
      relationshipSummary: "",
      source: "rules",
      provisional: false,
      needsScaffoldRefresh: true,
    } satisfies EvaluationResult);
  }

  const reason = receivedAnswer
    ? "The semantic evaluator replied, but its answer format could not be read. Your sentence passed the instant checks and is counted provisionally."
    : "The semantic evaluator was unavailable before returning an answer. Your sentence passed the instant checks and is counted provisionally.";
  return NextResponse.json(localizeRuleResult({ ...rulesFallback(input), reason }, input));
}
