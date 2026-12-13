import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Home from "./page";
import { vocabularyById } from "@/data/content";
import { createClassroomLink } from "@/lib/classroom-link";
import type { VocabularyWord } from "@/types/game";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), onAuth: vi.fn(),
  loadCloud: vi.fn(), saveCloud: vi.fn(), migrateImages: vi.fn(), loadLocal: vi.fn(),
}));
vi.mock("@/lib/supabase/browser", () => ({ createSupabaseBrowserClient: () => ({ auth: {
  getUser: mocks.getUser, signInWithPassword: mocks.signIn, signOut: mocks.signOut, onAuthStateChange: mocks.onAuth,
} }) }));
vi.mock("@/lib/teacher-cloud", () => ({
  CloudStudioConflict: class extends Error {},
  loadTeacherStudio: mocks.loadCloud, saveTeacherStudio: mocks.saveCloud, migrateStudioImages: mocks.migrateImages, uploadStudioImage: vi.fn(),
}));
vi.mock("@/lib/storage", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/storage")>()), loadStudioData: mocks.loadLocal }));

const teacherA = { id: "a", email: "a@example.test", user_metadata: { teaching_grade: "3" } };
const teacherB = { id: "b", email: "b@example.test", user_metadata: { teaching_grade: "4" } };
const aWord: VocabularyWord = { id: "custom-a-secret", number: 1001, word: "wordonlyfora", level: "L1", chinese: "", collocations: ["one", "two", "three"], image: "/illustration-studio/pending-word.svg", pronunciation: "/a/", fallbackStructure: "A" };
const bWord = { ...aWord, id: "custom-b-secret", word: "wordonlyforb" };
const aData = { words: [aWord], folders: [] };
const bData = { words: [bWord], folders: [] };
let authListener: (event: string, session: { user: typeof teacherA } | null) => void;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.resetAllMocks();
  mocks.onAuth.mockImplementation((callback) => { authListener = callback; return { data: { subscription: { unsubscribe: vi.fn() } } }; });
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.loadLocal.mockResolvedValue({ words: [], folders: [] });
  mocks.loadCloud.mockResolvedValue({ data: { words: [], folders: [] }, revision: 1 });
  mocks.saveCloud.mockResolvedValue(2);
  mocks.migrateImages.mockImplementation(async (data) => ({ data, unresolved: [] }));
});
afterEach(cleanup);

async function openLibraryBackup() {
  fireEvent.click(await screen.findByText("Library backup", { selector: "summary" }));
}

describe("student home navigation", () => {
  it("opens student setup from a language switch while the account check is pending", async () => {
    window.history.replaceState({}, "", "/?student=1");
    mocks.getUser.mockReturnValue(new Promise(() => {}));
    render(createElement(Home));
    expect(await screen.findByRole("heading", { name: "Join a teacher's table" })).toBeTruthy();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(mocks.loadCloud).not.toHaveBeenCalled();
  });

  it("lets a student explicitly open teacher sign in and clears the student URL context", async () => {
    window.history.replaceState({}, "", "/?student=1&classroom=old-class&source=language#setup");
    render(createElement(Home));
    fireEvent.click(await screen.findByRole("button", { name: "Teacher sign in" }));
    expect(await screen.findByLabelText("Email")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Join a teacher's table" })).toBeNull();
    expect(new URLSearchParams(window.location.search).has("student")).toBe(false);
    expect(new URLSearchParams(window.location.search).has("classroom")).toBe(false);
    expect(new URLSearchParams(window.location.search).get("source")).toBe("language");
    expect(window.location.hash).toBe("#setup");
  });

  it("keeps the shared classroom when switching from English to Chinese", async () => {
    const classroomUrl = new URL(createClassroomLink(window.location.origin, {
      learnerLevel: "developing", wordFocus: "school", durationMinutes: 8,
      languageCheckMode: "fast", customWords: [aWord],
    }));
    window.history.replaceState({}, "", `${classroomUrl.pathname}${classroomUrl.search}`);
    render(createElement(Home));
    const chineseLink = await screen.findByRole("link", { name: "中文" });
    const destination = new URL(chineseLink.getAttribute("href")!, window.location.origin);
    expect(destination.pathname).toBe("/zh");
    expect(destination.searchParams.get("classroom")).toBe(classroomUrl.searchParams.get("classroom"));
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(await screen.findByText("1 class words loaded. Add your name, then start.")).toBeTruthy();
  });
});

describe("teacher home", () => {
  it("keeps backup actions inside a compact, expandable control", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    render(createElement(Home));
    const toggle = await screen.findByText("Library backup", { selector: "summary" });
    expect(toggle.closest("details")?.open).toBe(false);
    fireEvent.click(toggle);
    expect(toggle.closest("details")?.open).toBe(true);
    expect(screen.getByRole("button", { name: "Export library backup" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restore library backup" })).toBeTruthy();
  });

  it("opens the teacher's cloud library after email login", async () => {
    mocks.signIn.mockResolvedValue({ data: { user: teacherA, session: { user: teacherA } }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: aData, revision: 1 });
    render(createElement(Home));
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: teacherA.email } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findAllByText("wordonlyfora")).length).toBeGreaterThan(0);
    expect(screen.getByText(teacherA.email)).toBeTruthy();
  });

  it("ignores a delayed identity response after a newer sign-in event", async () => {
    let finishOldRequest!: (value: unknown) => void;
    mocks.getUser.mockReturnValue(new Promise((resolve) => { finishOldRequest = resolve; }));
    mocks.loadCloud.mockResolvedValue({ data: bData, revision: 1 });
    render(createElement(Home));
    await act(async () => { authListener("SIGNED_IN", { user: teacherB }); });
    expect((await screen.findAllByText("wordonlyforb")).length).toBeGreaterThan(0);
    await act(async () => { finishOldRequest({ data: { user: teacherA }, error: null }); });
    expect(screen.getByText(teacherB.email)).toBeTruthy();
    expect(screen.queryByText(teacherA.email)).toBeNull();
    expect(mocks.loadCloud).not.toHaveBeenCalledWith(teacherA.id);
  });

  it("clears one teacher's in-memory words before loading another teacher", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValueOnce({ data: aData, revision: 1 }).mockResolvedValueOnce({ data: bData, revision: 1 });
    render(createElement(Home));
    expect((await screen.findAllByText("wordonlyfora")).length).toBeGreaterThan(0);
    expect(vocabularyById[aWord.id]).toBeTruthy();
    await act(async () => { authListener("SIGNED_IN", { user: teacherB }); });
    expect((await screen.findAllByText("wordonlyforb")).length).toBeGreaterThan(0);
    expect(screen.queryAllByText("wordonlyfora")).toHaveLength(0);
    expect(vocabularyById[aWord.id]).toBeUndefined();
  });

  it("imports the saved library only after the teacher chooses to do so", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: null, revision: null });
    mocks.loadLocal.mockResolvedValue(aData);
    render(createElement(Home));
    expect(await screen.findByRole("heading", { name: "Bring your saved words into your account" })).toBeTruthy();
    expect(mocks.saveCloud).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Import saved words" }));
    expect((await screen.findAllByText("wordonlyfora")).length).toBeGreaterThan(0);
    expect(mocks.saveCloud).toHaveBeenCalledWith(aData, null, teacherA.id);
  });

  it("asks before importing a local library and keeps it when cloud saving fails", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: null, revision: null });
    mocks.loadLocal.mockResolvedValue(aData);
    mocks.saveCloud.mockRejectedValue(new Error("Save failed"));
    render(createElement(Home));
    expect(await screen.findByRole("heading", { name: "Bring your saved words into your account" })).toBeTruthy();
    expect(mocks.saveCloud).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Import saved words" }));
    await waitFor(() => expect(mocks.saveCloud).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Bring your saved words into your account" })).toBeTruthy();
    expect(aData.words[0].word).toBe("wordonlyfora");
  });

  it("offers to merge a browser library even when a cloud library already exists", async () => {
    const legacyWord = { ...aWord, word: "oldword" };
    const cloudFolder = { id: "shared-folder", name: "Cloud", words: [aWord], createdAt: 1, updatedAt: 1 };
    const oldFolder = { ...cloudFolder, name: "Old", words: [legacyWord] };
    const local = { words: [legacyWord], folders: [oldFolder] };
    const cloud = { words: [aWord], folders: [cloudFolder] };
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: cloud, revision: 7 });
    mocks.loadLocal.mockResolvedValue(local);
    render(createElement(Home));
    expect(await screen.findByRole("heading", { name: "Bring your saved words into your account" })).toBeTruthy();
    expect(mocks.saveCloud).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Import saved words" }));
    await waitFor(() => expect(mocks.saveCloud).toHaveBeenCalled());
    const [merged, revision, owner] = mocks.saveCloud.mock.calls[0];
    expect(revision).toBe(7);
    expect(owner).toBe(teacherA.id);
    expect(merged.words.map((word: VocabularyWord) => word.word)).toEqual(["wordonlyfora", "oldword"]);
    expect(merged.words[0].id).not.toBe(merged.words[1].id);
    expect(merged.folders.map((folder: { name: string }) => folder.name)).toEqual(["Cloud", "Old"]);
    expect(merged.folders[0].id).not.toBe(merged.folders[1].id);
    expect(merged.folders[1].words[0].id).toBe(merged.words[1].id);
    expect(local.words[0].id).toBe(aWord.id);
  });

  it("keeps the cloud library when the teacher declines the local import", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: bData, revision: 4 });
    mocks.loadLocal.mockResolvedValue(aData);
    render(createElement(Home));
    fireEvent.click(await screen.findByRole("button", { name: "Continue without importing" }));
    expect((await screen.findAllByText("wordonlyforb")).length).toBeGreaterThan(0);
    expect(mocks.saveCloud).not.toHaveBeenCalled();
  });

  it("does not retry an import whose write result is uncertain", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: bData, revision: 4 });
    mocks.loadLocal.mockResolvedValue(aData);
    mocks.saveCloud.mockRejectedValue(new Error("Network disconnected"));
    render(createElement(Home));
    fireEvent.click(await screen.findByRole("button", { name: "Import saved words" }));
    expect(await screen.findByText(/Could not confirm whether the import was saved/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Import saved words" }) as HTMLButtonElement).disabled).toBe(true);
    expect(aData.words[0].word).toBe("wordonlyfora");
  });

  it("keeps browser words available after import without prompting again on reload", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: null, revision: null });
    mocks.loadLocal.mockResolvedValue(aData);
    const first = render(createElement(Home));
    fireEvent.click(await screen.findByRole("button", { name: "Import saved words" }));
    await openLibraryBackup();
    await screen.findByRole("button", { name: "Import browser words" });
    first.unmount();
    mocks.loadCloud.mockResolvedValue({ data: aData, revision: 2 });
    render(createElement(Home));
    await openLibraryBackup();
    expect(await screen.findByRole("button", { name: "Import browser words" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Bring your saved words into your account" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Import browser words" }));
    expect(await screen.findByText(/Importing again adds another copy/)).toBeTruthy();
  });
});

describe("cloud library safety", () => {
  it("clears another teacher's saving state after switching accounts", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: { words: [], folders: [] }, revision: 1 });
    mocks.saveCloud.mockImplementation(() => new Promise(() => {}));
    render(createElement(Home));
    const input = await screen.findByPlaceholderText(/Or paste words here/);
    fireEvent.change(input, { target: { value: "newword, meaning, L1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add words" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement).disabled).toBe(true));
    await act(async () => { authListener("SIGNED_IN", { user: teacherB }); });
    await screen.findByText(teacherB.email);
    await waitFor(() => expect((screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText("Saving your word library…")).toBeNull();
  });

  it("keeps sign out available after a conflict and further edits", async () => {
    const { CloudStudioConflict } = await import("@/lib/teacher-cloud");
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.saveCloud.mockRejectedValueOnce(new CloudStudioConflict());
    render(createElement(Home));
    const input = await screen.findByPlaceholderText(/Or paste words here/);
    fireEvent.change(input, { target: { value: "apple, fruit, L1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add words" }));
    await waitFor(() => expect(mocks.saveCloud).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(input, { target: { value: "compass, direction, L1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add words" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Sign out" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText(/Some changes could not be saved/)).toBeTruthy();
    expect(mocks.saveCloud).toHaveBeenCalledTimes(1);
  });

  it("blocks leaving while saving and allows it once the save finishes", async () => {
    let finish!: (revision: number) => void;
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.saveCloud.mockReturnValue(new Promise<number>((resolve) => { finish = resolve; }));
    render(createElement(Home));
    const input = await screen.findByPlaceholderText(/Or paste words here/);
    fireEvent.change(input, { target: { value: "apple, fruit, L1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add words" }));
    await screen.findByText("Saving your word library…");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    await waitFor(() => expect(mocks.saveCloud).toHaveBeenCalled());
    await act(async () => finish(2));
    await waitFor(() => expect(screen.queryByText("Saving your word library…")).toBeNull());
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });

  it("exports unsaved words and folders after a failed save", async () => {
    const folder = { id: "first", name: "First", words: [aWord], createdAt: 1, updatedAt: 1 };
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: { words: [aWord], folders: [folder] }, revision: 1 });
    mocks.saveCloud.mockRejectedValue(new Error("network unavailable"));
    let blob: Blob | undefined;
    const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn((value: Blob) => { blob = value; return "blob:test"; }) });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      render(createElement(Home));
      const input = await screen.findByPlaceholderText(/Or paste words here/);
      fireEvent.change(input, { target: { value: "newword, meaning, L1" } });
      fireEvent.click(screen.getByRole("button", { name: "Add words" }));
      fireEvent.click(await screen.findByRole("button", { name: "Download library backup" }));
      const raw = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob!);
      });
      const backup = JSON.parse(raw);
      expect(backup.format).toBe("wordcraft-studio-backup");
      expect(backup.words.map((word: VocabularyWord) => word.word)).toContain("newword");
      expect(backup.folders[0].name).toBe("First");
      expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
      await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalled());
    } finally {
      anchorClick.mockRestore();
      if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate); else Reflect.deleteProperty(URL, "createObjectURL");
      if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke); else Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  it("validates and restores an explicitly confirmed backup after migrating images", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: bData, revision: 5 });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const folder = { id: "first", name: "First", words: [aWord], createdAt: 1, updatedAt: 1 };
    const data = { words: [aWord], folders: [folder] };
    const backup = new File([JSON.stringify({ format: "wordcraft-studio-backup", version: 1, ...data })], "backup.json", { type: "application/json" });
    render(createElement(Home));
    await screen.findByText(teacherA.email);
    await openLibraryBackup();
    await screen.findByRole("button", { name: "Restore library backup" });
    fireEvent.change(screen.getByLabelText("Choose library backup"), { target: { files: [backup] } });
    await waitFor(() => expect(mocks.saveCloud).toHaveBeenCalledWith(data, 5, teacherA.id));
    expect(confirm).toHaveBeenCalled();
    expect(mocks.migrateImages).toHaveBeenCalledWith(data, expect.any(Function), "a");
    expect((await screen.findAllByText("wordonlyfora")).length).toBeGreaterThan(0);
    confirm.mockRestore();
  });

  it("refuses invalid backups and changed cloud revisions without replacing anything", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValueOnce({ data: bData, revision: 1 }).mockResolvedValue({ data: bData, revision: 2 });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(createElement(Home));
    await openLibraryBackup();
    await screen.findByRole("button", { name: "Restore library backup" });
    const input = screen.getByLabelText("Choose library backup");
    fireEvent.change(input, { target: { files: [new File(['{"format":"wordcraft-studio-backup","version":1,"words":[{}],"folders":[]}'], "invalid.json")] } });
    await screen.findAllByText(/Could not restore the backup/);
    expect(mocks.saveCloud).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Choose library backup"), { target: { files: [new File([JSON.stringify({ format: "wordcraft-studio-backup", version: 1, ...aData })], "valid.json")] } });
    await screen.findAllByText(/The cloud library changed elsewhere/);
    expect(mocks.saveCloud).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getAllByText("wordonlyforb").length).toBeGreaterThan(0);
    confirm.mockRestore();
  });

  it("does not replace the library if confirmation is declined", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: bData, revision: 1 });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(createElement(Home));
    await openLibraryBackup();
    await screen.findByRole("button", { name: "Restore library backup" });
    fireEvent.change(screen.getByLabelText("Choose library backup"), { target: { files: [new File([JSON.stringify({ format: "wordcraft-studio-backup", version: 1, ...aData })], "backup.json")] } });
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(mocks.migrateImages).not.toHaveBeenCalled();
    expect(mocks.saveCloud).not.toHaveBeenCalled();
    expect((await screen.findAllByText("wordonlyforb")).length).toBeGreaterThan(0);
    confirm.mockRestore();
  });

  it("keeps the current library if another device saves during restore", async () => {
    const { CloudStudioConflict } = await import("@/lib/teacher-cloud");
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: bData, revision: 1 });
    mocks.saveCloud.mockRejectedValue(new CloudStudioConflict());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(createElement(Home));
    await openLibraryBackup();
    await screen.findByRole("button", { name: "Restore library backup" });
    fireEvent.change(screen.getByLabelText("Choose library backup"), { target: { files: [new File([JSON.stringify({ format: "wordcraft-studio-backup", version: 1, ...aData })], "backup.json")] } });
    await screen.findAllByText(/The cloud library changed elsewhere/);
    expect(mocks.saveCloud).toHaveBeenCalledWith(aData, 1, teacherA.id);
    expect(screen.getAllByText("wordonlyforb").length).toBeGreaterThan(0);
    confirm.mockRestore();
  });

  it("keeps a backup available if a restore write has an uncertain outcome", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: bData, revision: 1 });
    mocks.saveCloud.mockRejectedValue(new Error("Network disconnected"));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(createElement(Home));
    await openLibraryBackup();
    await screen.findByRole("button", { name: "Restore library backup" });
    fireEvent.change(screen.getByLabelText("Choose library backup"), { target: { files: [new File([JSON.stringify({ format: "wordcraft-studio-backup", version: 1, ...aData })], "backup.json")] } });
    await screen.findAllByText(/Could not confirm whether the cloud library was replaced/);
    expect(screen.getByRole("button", { name: "Download library backup" })).toBeTruthy();
    expect(screen.getAllByText("wordonlyforb").length).toBeGreaterThan(0);
    confirm.mockRestore();
  });

  it("preserves the selected folder when a migrated image is saved", async () => {
    const oldImage = "https://example.test/old-image.png";
    const newImage = "https://cdn.public.blob.vercel-storage.com/new.png";
    const oldWord = { ...aWord, image: oldImage };
    const first = { id: "first", name: "First", words: [oldWord], createdAt: 1, updatedAt: 1 };
    const second = { id: "second", name: "Second", words: [bWord], createdAt: 1, updatedAt: 1 };
    mocks.getUser.mockResolvedValue({ data: { user: teacherA }, error: null });
    mocks.loadCloud.mockResolvedValue({ data: { words: [oldWord], folders: [first, second] }, revision: 1 });
    mocks.migrateImages.mockImplementation(async (data) => ({
      data: { ...data, words: data.words.map((word: VocabularyWord) => word.image === oldImage ? { ...word, image: newImage } : word), folders: data.folders.map((folder: typeof first) => ({ ...folder, words: folder.words.map((word: VocabularyWord) => word.image === oldImage ? { ...word, image: newImage } : word) })) }, unresolved: [],
    }));
    render(createElement(Home));
    const folder = await screen.findByLabelText(/Class folder for this round/) as HTMLSelectElement;
    fireEvent.change(folder, { target: { value: "second" } });
    const input = screen.getByPlaceholderText(/Or paste words here/);
    fireEvent.change(input, { target: { value: "newword, meaning, L1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add words" }));
    await waitFor(() => expect(mocks.saveCloud).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Saving your word library…")).toBeNull());
    expect(folder.value).toBe("second");
    expect(vocabularyById[oldWord.id]?.image).toBe(newImage);
  });
});
