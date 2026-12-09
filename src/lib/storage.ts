import type { MatchState, VocabularyWord } from "@/types/game";
import { createBingoProgress } from "@/lib/bingo";
import type { LanguageCheckMode, MatchMode } from "@/types/game";
import { normalizeClassFolders, type ClassFolder } from "@/lib/classroom-folders";
import { normalizeImportedWordImage } from "@/lib/illustration";

const CURRENT_MATCH_KEY = "vocabulary-builder.current-match";
const HISTORY_KEY = "vocabulary-builder.match-history";
const SETTINGS_KEY = "vocabulary-builder.settings";
const HIDE_IMAGES_UNTIL_CLICK_KEY = "wordcraft.hide-images-until-click.v2";
const CUSTOM_WORDS_KEY = "vocabulary-builder.custom-words";
const CLASS_FOLDERS_KEY = "vocabulary-builder.class-folders";
const STUDIO_DATABASE = "wordcraft-studio";
const STUDIO_STORE = "data";
const STUDIO_KEY = "studio";

export interface StudioData { words: VocabularyWord[]; folders: ClassFolder[] }

function normalizeStudioData(value: unknown): StudioData {
  if (!value || typeof value !== "object") throw new Error("Invalid saved studio data");
  const data = value as Partial<StudioData>;
  if (!Array.isArray(data.words) || !Array.isArray(data.folders)) throw new Error("Invalid saved studio data");
  return { words: data.words.map(normalizeStoredWord), folders: normalizeClassFolders(data.folders) };
}

/** Read legacy data without silently turning malformed data into an empty library. */
export function loadLegacyStudioData(): StudioData {
  const words = window.localStorage.getItem(CUSTOM_WORDS_KEY);
  const folders = window.localStorage.getItem(CLASS_FOLDERS_KEY);
  return normalizeStudioData({ words: words ? JSON.parse(words) : [], folders: folders ? JSON.parse(folders) : [] });
}

function openStudioDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error("IndexedDB is unavailable")); return; }
    const request = window.indexedDB.open(STUDIO_DATABASE, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STUDIO_STORE)) request.result.createObjectStore(STUDIO_STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open studio storage"));
    request.onblocked = () => reject(new Error("Studio storage is blocked by another tab"));
  });
}

async function readStudioData(): Promise<unknown> {
  const db = await openStudioDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STUDIO_STORE, "readonly");
    const request = transaction.objectStore(STUDIO_STORE).get(STUDIO_KEY);
    transaction.oncomplete = () => { db.close(); resolve(request.result); };
    transaction.onabort = transaction.onerror = () => { db.close(); reject(transaction.error || new Error("Could not read studio storage")); };
  });
}

async function writeStudioData(data: StudioData): Promise<void> {
  const db = await openStudioDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STUDIO_STORE, "readwrite");
    transaction.objectStore(STUDIO_STORE).put(data, STUDIO_KEY);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onabort = transaction.onerror = () => { db.close(); reject(transaction.error || new Error("Could not save studio storage")); };
  });
}

let studioWriteQueue: Promise<void> = Promise.resolve();

/** Serialize complete snapshots so a slow earlier save cannot overwrite a later one. */
export function saveStudioData(data: StudioData): Promise<void> {
  const write = studioWriteQueue.catch(() => {}).then(() => writeStudioData(data));
  studioWriteQueue = write;
  return write;
}

/** Migrate legacy data only after a successful IndexedDB read; retain the old copy. */
export async function loadStudioData(): Promise<StudioData> {
  const stored = await readStudioData();
  if (stored !== undefined) return normalizeStudioData(stored);
  const legacy = loadLegacyStudioData();
  await saveStudioData(legacy);
  return legacy;
}

/** Scope personal settings and matches by authenticated user; no scope preserves legacy behavior. */
function scopedKey(base: string, userId?: string) {
  return userId ? `${base}.user.${encodeURIComponent(userId)}` : base;
}

export interface SavedSettings { mode: MatchMode; names: string[]; languageCheckMode?: LanguageCheckMode; }

function normalizeStoredWord(word: VocabularyWord): VocabularyWord {
  const legacy = word.word.match(/^\s*([^,\uFF0C;]+?)\s*[,\uFF0C;]\s*(.*?)\s*[,\uFF0C;]\s*(L[123])\s*$/i);
  const normalized = legacy ? {
    ...word,
    word: legacy[1].trim(),
    chinese: word.chinese || legacy[2].trim(),
    level: legacy[3].toUpperCase() as VocabularyWord["level"],
    fallbackStructure: legacy[1].trim().replace(/^(.)/, (letter) => letter.toUpperCase()),
    image: normalizeImportedWordImage(word.image),
  } : { ...word, image: normalizeImportedWordImage(word.image) };
  return normalized;
}

export function loadCustomWords(): VocabularyWord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_WORDS_KEY);
    const parsed = raw ? JSON.parse(raw) as VocabularyWord[] : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeStoredWord);
  } catch { return []; }
}

export function saveCustomWords(words: VocabularyWord[]) {
  if (typeof window !== "undefined") window.localStorage.setItem(CUSTOM_WORDS_KEY, JSON.stringify(words));
}

export function loadClassFolders(): ClassFolder[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CLASS_FOLDERS_KEY);
    return normalizeClassFolders(raw ? JSON.parse(raw) : []);
  } catch { return []; }
}

export function saveClassFolders(folders: ClassFolder[]) {
  if (typeof window !== "undefined") window.localStorage.setItem(CLASS_FOLDERS_KEY, JSON.stringify(folders));
}

export function loadSettings(userId?: string): SavedSettings | null {
  if (typeof window === "undefined") return null;
  try { const raw = window.localStorage.getItem(scopedKey(SETTINGS_KEY, userId)); return raw ? JSON.parse(raw) as SavedSettings : null; } catch { return null; }
}

export function saveSettings(settings: SavedSettings, userId?: string) {
  if (typeof window !== "undefined") window.localStorage.setItem(scopedKey(SETTINGS_KEY, userId), JSON.stringify(settings));
}

export function loadHideImagesUntilClick(userId?: string) {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(scopedKey(HIDE_IMAGES_UNTIL_CLICK_KEY, userId)) === "true";
}

export function saveHideImagesUntilClick(hidden: boolean, userId?: string) {
  if (typeof window !== "undefined") window.localStorage.setItem(scopedKey(HIDE_IMAGES_UNTIL_CLICK_KEY, userId), String(hidden));
}

type StoredStructure = MatchState["players"][number]["structures"][number] & { imageFromWord?: string };

function compactMatch(state: MatchState): MatchState {
  return { ...state, players: state.players.map((player) => ({ ...player, structures: player.structures.map((structure) => (
    structure.image?.startsWith("data:image/")
      ? { ...structure, image: undefined, imageFromWord: structure.sourceWords.length === 1 ? structure.sourceWords[0] : undefined }
      : structure
  )) })) };
}

export function loadMatch(imageForWord?: (wordId: string) => string | undefined, userId?: string): MatchState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(scopedKey(CURRENT_MATCH_KEY, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MatchState;
    const wordPool = [...new Set([...parsed.players.flatMap((player) => player.hand || []), ...(parsed.drawPile || [])])];
    return { ...parsed, players: parsed.players.map((player) => ({ ...player, bingo: player.bingo || createBingoProgress(wordPool), structures: player.structures.map((structure: StoredStructure) => ({ ...structure, image: structure.image || (structure.imageFromWord ? imageForWord?.(structure.imageFromWord) : undefined) })) })) };
  } catch { return null; }
}

export function saveMatch(state: MatchState, userId?: string) {
  if (typeof window === "undefined") return false;
  try { window.localStorage.setItem(scopedKey(CURRENT_MATCH_KEY, userId), JSON.stringify(compactMatch(state))); return true; }
  catch { return false; }
}

export function clearMatch(userId?: string) {
  if (typeof window !== "undefined") window.localStorage.removeItem(scopedKey(CURRENT_MATCH_KEY, userId));
}

export function saveHistory(state: MatchState, userId?: string) {
  if (typeof window === "undefined") return;
  try {
    const history = JSON.parse(window.localStorage.getItem(scopedKey(HISTORY_KEY, userId)) || "[]") as MatchState[];
    window.localStorage.setItem(scopedKey(HISTORY_KEY, userId), JSON.stringify([state, ...history].slice(0, 10).map(compactMatch)));
  } catch { /* Storage is optional; the match remains playable. */ }
}
