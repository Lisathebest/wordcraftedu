import type { StudioData } from "@/lib/storage";
import type { VocabularyWord } from "@/types/game";

export interface CloudStudio { data: StudioData | null; revision: number | null }

export class CloudStudioConflict extends Error {
  constructor() { super("This library was changed elsewhere. Reload it before saving to avoid overwriting newer work."); }
}

export async function loadTeacherStudio(expectedUserId: string): Promise<CloudStudio> {
  const response = await fetch("/api/teacher-studio", { cache: "no-store", headers: { "X-Wordcraft-User-Id": expectedUserId } });
  const body = await response.json() as CloudStudio & { message?: string };
  if (!response.ok) throw new Error(body.message || "Could not load your cloud library.");
  return body;
}

export async function saveTeacherStudio(data: StudioData, revision: number | null, expectedUserId: string): Promise<number> {
  const response = await fetch("/api/teacher-studio", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data, revision, expectedUserId }),
  });
  const body = await response.json() as { revision?: number; message?: string };
  if (response.status === 409) throw new CloudStudioConflict();
  if (!response.ok || typeof body.revision !== "number") throw new Error(body.message || "Could not save your cloud library.");
  return body.revision;
}

const MAX_MIGRATION_IMAGE_BYTES = 3 * 1024 * 1024;
// Avoid waiting for the same expired or CORS-blocked link on every edit.
// A page reload retries it, which also allows temporary network errors to recover.
const unavailableRemoteImages = new Set<string>();

async function mapInBatches<T, U>(items: T[], convert: (item: T) => Promise<U>) {
  const result: U[] = [];
  for (let i = 0; i < items.length; i += 3) result.push(...await Promise.all(items.slice(i, i + 3).map(convert)));
  return result;
}

function isPersistentBlob(image: string) {
  try {
    const url = new URL(image);
    return url.protocol === "https:" && url.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch { return false; }
}

/** Copy old browser images into Blob first. The input is never changed. */
export async function migrateStudioImages(
  data: StudioData,
  upload: (dataUrl: string) => Promise<string>,
  expectedUserId?: string,
): Promise<{ data: StudioData; unresolved: { id: string; word: string }[] }> {
  const imageUploads = new Map<string, Promise<string | null>>();
  const unresolved: { id: string; word: string }[] = [];
  const migrateWord = async (word: VocabularyWord): Promise<VocabularyWord> => {
    const image = word.image;
    if (!image || image.startsWith("/") || isPersistentBlob(image)) return { ...word };
    if (!image.startsWith("data:image/") && !/^https?:\/\//i.test(image)) {
      throw new Error(`The image for ${word.word} has an unsupported address. The original library is still on this device.`);
    }
    let task = imageUploads.get(image);
    if (!task) {
      task = (async () => {
        let dataUrl = image;
        if (!image.startsWith("data:image/")) {
          // The remote source might expire after an earlier successful upload
          // but before the whole library can be committed. Check the source's
          // teacher-scoped cache before trying that URL again.
          const sourceCache = expectedUserId ? await prepareMigrationCache(image, expectedUserId) : null;
          if (sourceCache?.cached) return sourceCache.cached;
          if (unavailableRemoteImages.has(image)) return null;
          let response: Response;
          try { response = await fetch(image, { mode: "cors", signal: AbortSignal.timeout(15000) }); }
          catch { unavailableRemoteImages.add(image); return null; }
          if (!response.ok) { unavailableRemoteImages.add(image); return null; }
          const blob = await response.blob();
          if (!/^image\/(png|jpeg|webp|gif)$/i.test(blob.type) || !blob.size || blob.size > MAX_MIGRATION_IMAGE_BYTES) {
            unavailableRemoteImages.add(image);
            return null;
          }
          dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image."));
            reader.onerror = () => reject(new Error("Could not read image."));
            reader.readAsDataURL(blob);
          });
          const saved = await upload(dataUrl);
          if (sourceCache) rememberMigration(sourceCache.key, saved);
          return saved;
        }
        return upload(dataUrl);
      })();
      imageUploads.set(image, task);
    }
    const savedImage = await task;
    if (!savedImage) {
      if (!unresolved.some((item) => item.id === word.id)) unresolved.push({ id: word.id, word: word.word });
      return { ...word };
    }
    return { ...word, image: savedImage, shareImage: savedImage };
  };
  const words = await mapInBatches(data.words, migrateWord);
  const folders: StudioData["folders"] = [];
  for (const folder of data.folders) folders.push({ ...folder, words: await mapInBatches(folder.words, migrateWord) });
  return { data: { words, folders }, unresolved };
}

// Remember each completed upload before continuing with the next batch. A large
// library can then resume after a quota limit, network failure, or page reload
// without uploading the same images again. The cache is scoped to the teacher
// and contains only content hashes and Blob URLs, never the image data itself.
const pendingImageUploads = new Map<string, Promise<string>>();
const MIGRATION_CACHE_PREFIX = "wordcraft.image-migration.v1.";

async function migrationCacheKey(image: string, userId: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("This browser cannot safely track image import progress. Your original library remains on this device.");
  const bytes = new TextEncoder().encode(`${userId}\n${image}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return MIGRATION_CACHE_PREFIX + Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

async function prepareMigrationCache(image: string, expectedUserId: string): Promise<{ key: string; cached: string | null }> {
  const key = await migrationCacheKey(image, expectedUserId);
  let cached: string | null;
  try {
    cached = window.localStorage.getItem(key);
    // Verify local storage is writable before spending quota on an upload.
    // This deliberately does not replace a previously completed migration.
    if (!cached || !isPersistentBlob(cached)) window.localStorage.setItem(key, "pending");
  } catch {
    throw new Error("This browser cannot save image import progress. Your original library remains on this device.");
  }
  return { key, cached: cached && isPersistentBlob(cached) ? cached : null };
}

function rememberMigration(key: string, url: string) {
  if (!isPersistentBlob(url)) throw new Error("Image storage returned an invalid address. Your original library remains on this device.");
  try { window.localStorage.setItem(key, url); }
  catch { throw new Error("An image was uploaded, but this browser could not remember import progress. Your original library remains on this device."); }
}

export async function uploadStudioImage(image: string, expectedUserId: string): Promise<string> {
  const { key, cached } = await prepareMigrationCache(image, expectedUserId);
  if (cached) return cached;
  const pending = pendingImageUploads.get(key);
  if (pending) return pending;
  const task = uploadAndRememberStudioImage(image, expectedUserId, key);
  pendingImageUploads.set(key, task);
  try { return await task; }
  finally { if (pendingImageUploads.get(key) === task) pendingImageUploads.delete(key); }
}

async function uploadAndRememberStudioImage(image: string, expectedUserId: string, key: string): Promise<string> {
  const response = await fetch("/api/migrate-illustration", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image, expectedUserId }),
  });
  const body = await response.json() as { image?: string; message?: string; error?: string };
  if (!response.ok || !body.image) throw new Error(body.message || body.error || "Could not save an image to cloud storage. The original library is still on this device.");
  rememberMigration(key, body.image);
  return body.image;
}
