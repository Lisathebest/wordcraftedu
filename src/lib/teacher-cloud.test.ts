import { afterEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { CloudStudioConflict, loadTeacherStudio, migrateStudioImages, saveTeacherStudio, uploadStudioImage } from "@/lib/teacher-cloud";
import type { StudioData } from "@/lib/storage";
import type { VocabularyWord } from "@/types/game";

const image = "data:image/png;base64,aGVsbG8=";
const word: VocabularyWord = { id: "custom-star", number: 1001, word: "star", chinese: "星星", level: "L1", collocations: ["star", "a star", "the star"], image, pronunciation: "/star/", fallbackStructure: "Star" };
const legacy: StudioData = { words: [word, { ...word, id: "custom-moon", word: "moon", image: "https://expired.example/image.png" }], folders: [{ id: "class-a", name: "A", words: [word], createdAt: 1, updatedAt: 1 }] };

afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

describe("teacher library migration", () => {
  it("binds a library read to the expected signed-in teacher", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: null, revision: null }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await loadTeacherStudio("teacher-42");
    expect(fetchMock).toHaveBeenCalledWith("/api/teacher-studio", { cache: "no-store", headers: { "X-Wordcraft-User-Id": "teacher-42" } });
  });
  it("copies available image data once, preserves inaccessible old links, and reports those words", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("CORS or unavailable")));
    const upload = vi.fn().mockResolvedValue("https://xyz.public.blob.vercel-storage.com/star.png");
    const result = await migrateStudioImages(legacy, upload);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(image);
    expect(result.data.words[0].image).toBe("https://xyz.public.blob.vercel-storage.com/star.png");
    expect(result.data.folders[0].words[0].image).toBe(result.data.words[0].image);
    expect(result.data.words[1].image).toBe("https://expired.example/image.png");
    expect(result.unresolved).toEqual([{ id: "custom-moon", word: "moon" }]);
    expect(legacy.words[0].image).toBe(image);
  });

  it("fails without modifying local data if uploading an available image fails", async () => {
    const upload = vi.fn().mockRejectedValue(new Error("Cloud storage unavailable"));
    await expect(migrateStudioImages(legacy, upload)).rejects.toThrow("Cloud storage unavailable");
    expect(legacy.words[0].image).toBe(image);
    expect(legacy.folders[0].words[0].image).toBe(image);
  });

  it("resumes a library larger than the daily image quota without reuploading completed images", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const images = Array.from({ length: 101 }, (_, i) => ({ ...word, id: `word-${i}`, image: `data:image/png;base64,${i}` }));
    const library: StudioData = { words: images, folders: [] };
    let day = 1;
    const received: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, request: RequestInit) => {
      const { image: uploaded } = JSON.parse(request.body as string) as { image: string };
      received.push(uploaded);
      if (day === 1 && received.length > 100) return new Response(JSON.stringify({ message: "Daily limit reached" }), { status: 429 });
      return new Response(JSON.stringify({ image: `https://xyz.public.blob.vercel-storage.com/${uploaded.split(",")[1]}.png` }), { status: 200 });
    }));
    await expect(migrateStudioImages(library, (item) => uploadStudioImage(item, "teacher-a"))).rejects.toThrow("Daily limit reached");
    expect(received).toHaveLength(101);
    expect(library.words[0].image).toBe(images[0].image);
    day = 2;
    // A reload clears in-memory promises but must preserve completed uploads.
    vi.resetModules();
    const reloaded = await import("@/lib/teacher-cloud");
    const result = await reloaded.migrateStudioImages(library, (item) => reloaded.uploadStudioImage(item, "teacher-a"));
    expect(received).toHaveLength(102);
    expect(result.data.words.every((item) => item.image.startsWith("https://xyz.public.blob.vercel-storage.com/"))).toBe(true);
  });

  it("recovers an already-uploaded remote image after its source expires, scoped to the teacher", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const source = "https://temporary.example/previously-available.png";
    const cloudImage = "https://xyz.public.blob.vercel-storage.com/previous.png";
    const secondImage = "data:image/png;base64,c2Vjb25k";
    const remoteWord = { ...word, image: source };
    const library: StudioData = { words: [remoteWord, remoteWord, remoteWord, { ...word, id: "second", image: secondImage }], folders: [] };
    const remoteFetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["first"], { type: "image/png" }) });
    vi.stubGlobal("fetch", remoteFetch);
    let uploads = 0;
    const upload = vi.fn(async () => {
      uploads++;
      if (uploads === 2) throw new Error("Daily limit reached");
      return cloudImage;
    });
    await expect(migrateStudioImages(library, upload, "teacher-a")).rejects.toThrow("Daily limit reached");
    expect(remoteFetch).toHaveBeenCalledTimes(1);
    expect(library.words[0].image).toBe(source);

    // Simulate a new page after the original remote URL has expired.
    vi.resetModules();
    const reloaded = await import("@/lib/teacher-cloud");
    remoteFetch.mockRejectedValue(new TypeError("expired"));
    const retryUpload = vi.fn().mockResolvedValue(cloudImage);
    const restored = await reloaded.migrateStudioImages(library, retryUpload, "teacher-a");
    expect(restored.data.words[0].image).toBe(cloudImage);
    expect(remoteFetch).toHaveBeenCalledTimes(1);
    expect(retryUpload).toHaveBeenCalledTimes(1);

    // A different teacher must not reuse teacher-a's source mapping.
    const other = await reloaded.migrateStudioImages(library, retryUpload, "teacher-b");
    expect(remoteFetch).toHaveBeenCalledTimes(2);
    expect(other.data.words[0].image).toBe(source);
    expect(other.unresolved.some((item) => item.id === remoteWord.id)).toBe(true);
  });

  it("does not reuse one teacher's cached image for another teacher", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ image: "https://xyz.public.blob.vercel-storage.com/star.png" }), { status: 200 }));
    // A Response body can be consumed only once.
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ image: "https://xyz.public.blob.vercel-storage.com/star.png" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await uploadStudioImage(image, "teacher-a");
    await uploadStudioImage(image, "teacher-a");
    await uploadStudioImage(image, "teacher-b");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not upload if the browser cannot save import progress", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage full"); });
    try {
      await expect(uploadStudioImage(image, "teacher-a")).rejects.toThrow("cannot save image import progress");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally { write.mockRestore(); }
  });

  it("rejects stale writes rather than overwriting another session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: "stale" }), { status: 409 })));
    await expect(saveTeacherStudio(legacy, 2, "teacher-1")).rejects.toBeInstanceOf(CloudStudioConflict);
  });
});
