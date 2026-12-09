import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadStudioData, saveStudioData } from "@/lib/storage";
import type { VocabularyWord } from "@/types/game";

const word: VocabularyWord = { id: "custom-compass", number: 1000, word: "compass", level: "L1", chinese: "指南针", collocations: ["a compass", "use a compass", "read a compass"], image: "data:image/png;base64,aGVsbG8=", pronunciation: "/compass/", fallbackStructure: "Compass" };

function mockDatabase(options: { failRead?: boolean; failWrite?: boolean } = {}) {
  let stored: unknown;
  let writes = 0;
  const db = {
    objectStoreNames: { contains: () => true },
    close: () => {},
    transaction: (_name: string, mode: string) => {
      const tx: { error: Error | null; oncomplete?: () => void; onabort?: () => void; onerror?: () => void; objectStore: () => unknown } = {
        error: null,
        objectStore: () => ({
          get: () => {
            const request: { result?: unknown } = {};
            setTimeout(() => {
              if (options.failRead) { tx.error = new Error("read failed"); tx.onabort?.(); }
              else { request.result = stored; tx.oncomplete?.(); }
            }, 0);
            return request;
          },
          put: (value: unknown) => {
            const writeNumber = ++writes;
            setTimeout(() => {
              if (options.failWrite) { tx.error = new Error("write failed"); tx.onabort?.(); }
              else { stored = structuredClone(value); tx.oncomplete?.(); }
            }, writeNumber === 1 ? 15 : 0);
          },
        }),
      };
      if (mode !== "readonly" && mode !== "readwrite") throw new Error("unexpected mode");
      return tx;
    },
  };
  const indexedDB = {
    open: () => {
      const request: { result: typeof db; onsuccess?: () => void } = { result: db };
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    },
  };
  vi.stubGlobal("indexedDB", indexedDB);
  return { get stored() { return stored; }, get writes() { return writes; } };
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("studio browser storage", () => {
  it("migrates old words and folders without deleting the legacy data", async () => {
    const mock = mockDatabase();
    const raw = JSON.stringify([word]);
    window.localStorage.setItem("vocabulary-builder.custom-words", raw);
    const data = await loadStudioData();
    expect(data.words[0].image).toBe(word.image);
    expect(mock.stored).toEqual(data);
    expect(window.localStorage.getItem("vocabulary-builder.custom-words")).toBe(raw);
  });

  it("does not overwrite data if the database cannot be read", async () => {
    const mock = mockDatabase({ failRead: true });
    window.localStorage.setItem("vocabulary-builder.custom-words", JSON.stringify([word]));
    await expect(loadStudioData()).rejects.toThrow("read failed");
    expect(mock.writes).toBe(0);
    expect(window.localStorage.getItem("vocabulary-builder.custom-words")).toContain("compass");
  });

  it("serializes saves so the latest snapshot wins", async () => {
    const mock = mockDatabase();
    const first = saveStudioData({ words: [word], folders: [] });
    const second = saveStudioData({ words: [{ ...word, word: "updated" }], folders: [] });
    await Promise.all([first, second]);
    expect(mock.stored).toMatchObject({ words: [{ word: "updated" }] });
  });

  it("surfaces write errors and leaves the legacy data intact", async () => {
    const mock = mockDatabase({ failWrite: true });
    window.localStorage.setItem("vocabulary-builder.custom-words", JSON.stringify([word]));
    await expect(loadStudioData()).rejects.toThrow("write failed");
    expect(mock.stored).toBeUndefined();
    expect(window.localStorage.getItem("vocabulary-builder.custom-words")).toContain("compass");
  });
});

describe("match storage", () => {
  it("stores image references compactly and restores the image from the word library", async () => {
    const { createMatch } = await import("@/lib/game-engine");
    const { loadMatch, saveHistory, saveMatch } = await import("@/lib/storage");
    const match = createMatch("solo", ["A"]);
    match.players[0].structures.push({ id: "one", name: "Compass", sourceWords: [word.id], level: 1, image: word.image, builtAt: 1 });
    expect(saveMatch(match)).toBe(true);
    expect(window.localStorage.getItem("vocabulary-builder.current-match")).not.toContain(word.image);
    expect(loadMatch((id) => id === word.id ? word.image : undefined)?.players[0].structures[0].image).toBe(word.image);
    expect(match.players[0].structures[0].image).toBe(word.image);
    saveHistory(match);
    expect(window.localStorage.getItem("vocabulary-builder.match-history")).not.toContain(word.image);
  });

  it("keeps legacy saved image URLs and reports quota errors", async () => {
    const { createMatch } = await import("@/lib/game-engine");
    const { loadMatch, saveMatch } = await import("@/lib/storage");
    const match = createMatch("solo", ["A"]);
    match.players[0].structures.push({ id: "one", name: "Compass", sourceWords: [word.id], level: 1, image: "https://example.com/old.png", builtAt: 1 });
    window.localStorage.setItem("vocabulary-builder.current-match", JSON.stringify(match));
    expect(loadMatch()?.players[0].structures[0].image).toBe("https://example.com/old.png");
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota exceeded", "QuotaExceededError"); });
    expect(saveMatch(match)).toBe(false);
    setItem.mockRestore();
  });
});

describe("teacher-scoped local settings and matches", () => {
  it("keeps settings and matches separate across teachers and legacy data", async () => {
    const { createMatch } = await import("@/lib/game-engine");
    const { clearMatch, loadMatch, loadSettings, saveHistory, saveHideImagesUntilClick, loadHideImagesUntilClick, saveMatch, saveSettings } = await import("@/lib/storage");
    const teacherA = "user-a";
    const teacherB = "user-b";
    const first = createMatch("solo", ["Teacher A"]);
    const second = createMatch("solo", ["Teacher B"]);
    saveSettings({ mode: "solo", names: ["A"] }, teacherA);
    saveSettings({ mode: "student", names: ["B"] }, teacherB);
    saveSettings({ mode: "solo", names: ["Legacy"] });
    saveHideImagesUntilClick(true, teacherA);
    saveMatch(first, teacherA);
    saveMatch(second, teacherB);
    saveHistory(first, teacherA);
    saveHistory(second, teacherB);
    expect(loadSettings(teacherA)?.names).toEqual(["A"]);
    expect(loadSettings(teacherB)?.names).toEqual(["B"]);
    expect(loadSettings()?.names).toEqual(["Legacy"]);
    expect(loadHideImagesUntilClick(teacherA)).toBe(true);
    expect(loadHideImagesUntilClick(teacherB)).toBe(false);
    expect(loadMatch(undefined, teacherA)?.id).toBe(first.id);
    expect(loadMatch(undefined, teacherB)?.id).toBe(second.id);
    expect(loadMatch()).toBeNull();
    expect(window.localStorage.getItem("vocabulary-builder.match-history.user.user-a")).toContain(first.id);
    expect(window.localStorage.getItem("vocabulary-builder.match-history.user.user-b")).toContain(second.id);
    clearMatch(teacherA);
    expect(loadMatch(undefined, teacherA)).toBeNull();
    expect(loadMatch(undefined, teacherB)?.id).toBe(second.id);
  });
});
