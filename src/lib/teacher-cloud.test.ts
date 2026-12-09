import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudStudioConflict, loadTeacherStudio, migrateStudioImages, saveTeacherStudio } from "@/lib/teacher-cloud";
import type { StudioData } from "@/lib/storage";
import type { VocabularyWord } from "@/types/game";

const image = "data:image/png;base64,aGVsbG8=";
const word: VocabularyWord = { id: "custom-star", number: 1001, word: "star", chinese: "星星", level: "L1", collocations: ["star", "a star", "the star"], image, pronunciation: "/star/", fallbackStructure: "Star" };
const legacy: StudioData = { words: [word, { ...word, id: "custom-moon", word: "moon", image: "https://expired.example/image.png" }], folders: [{ id: "class-a", name: "A", words: [word], createdAt: 1, updatedAt: 1 }] };

afterEach(() => vi.unstubAllGlobals());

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

  it("rejects stale writes rather than overwriting another session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: "stale" }), { status: 409 })));
    await expect(saveTeacherStudio(legacy, 2, "teacher-1")).rejects.toBeInstanceOf(CloudStudioConflict);
  });
});
