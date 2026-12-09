export type Level = "L1" | "L2" | "L3";
export type MatchMode = "solo" | "local" | "student";
export type MatchStatus = "setup" | "playing" | "finished";
export type InputMethod = "text" | "voice";
export type LanguageCheckMode = "fast" | "ai";
export type AbilityId = "preview" | "shield" | "exchange" | "social";

export interface VocabularyWord {
  id: string;
  number: number;
  word: string;
  level: Level;
  chinese: string;
  collocations: [string, string, string];
  image: string;
  /** Original provider URL, used for classroom sharing when available. It may expire. */
  shareImage?: string;
  /** Prompt/style version used for the generated image. */
  illustrationVersion?: number;
  pronunciation: string;
  fallbackStructure: string;
}

export interface Recipe {
  id: string;
  ingredients: [string, string];
  result: string;
  reward: number;
  discoveryText: string;
  /** Formula visibility tier in the recipe book. */
  unlockTier: 1 | 2 | 3;
  /** Supplied vocabulary art reused as the building illustration in the MVP. */
  buildingImage: string;
  ability?: AbilityId;
  /** The floor where the building's ability lives. */
  abilityFloor?: number;
}

export interface BuiltStructure {
  id: string;
  name: string;
  sourceWords: string[];
  level: number;
  /** A recipe/fallback image. Optional keeps saved matches from older builds readable. */
  image?: string;
  ability?: AbilityId;
  abilityFloor?: number;
  builtAt: number;
}

export interface PlayerState {
  id: string;
  name: string;
  hand: string[];
  bingo: BingoProgress;
  familiarity: Record<string, number>;
  lastUsed: Record<string, number>;
  structures: BuiltStructure[];
  discoveredRecipes: string[];
  score: number;
  usedAbilities: AbilityId[];
  shieldActive: boolean;
}

export interface BingoProgress {
  /** The active board is sized to the number of distinct words in its pool, up to 3×3. */
  size: number;
  cards: { wordId: string; lit: boolean }[];
  /** Cumulative completed rows, columns, and diagonals across this player's round. */
  bingos: number;
  boardsCompleted: number;
}

export interface SubmissionRecord {
  id: string;
  playerId: string;
  sentence: string;
  targetWords: string[];
  valid: boolean;
  source: EvaluationResult["source"];
  feedback: string;
  createdAt: number;
  /** Set only when the learner chooses to save this attempt for review. */
  grammarMistake?: boolean;
}

export interface MatchMetrics {
  attempts: number;
  successfulCrafts: number;
  pronunciationUses: number;
  invalidRetries: number;
  evaluationTotalMs: number;
}

export interface MatchState {
  id: string;
  mode: MatchMode;
  players: PlayerState[];
  activeSeat: number;
  remainingSeconds: number;
  wordOwnership: Record<string, string>;
  drawPile: string[];
  submissions: SubmissionRecord[];
  status: MatchStatus;
  metrics: MatchMetrics;
  pronunciationPenalty: boolean;
  previewWord?: string;
  /** Short-lived feedback for local multiplayer ability interactions. */
  lastInteraction?: string;
}

export interface EvaluationRequest {
  sentence: string;
  inputMethod: InputMethod;
  targetWords: string[];
  gradeBand: "4" | "5-6" | "7-9";
  feedbackLanguage?: "en" | "zh-CN";
  /** All available beginner word blocks, including repeated instances. */
  wordBlocks?: string[];
}

export interface EvaluationResult {
  valid: boolean;
  confidence: number;
  reason: string;
  correctedSentence: string;
  relationshipSummary: string;
  source: "rules" | "ai" | "rules-fallback";
  provisional: boolean;
  /** The supplied exercise needs new blocks; this is not a learner mistake. */
  needsScaffoldRefresh?: boolean;
}

export interface MatchSummary {
  playerId: string;
  score: number;
  craftedStructures: BuiltStructure[];
  highestFamiliarityWord?: string;
  successfulUses: number;
  reviewItems: string[];
  grammarMistakes: SubmissionRecord[];
}
