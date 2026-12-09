import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Home from "./page";
import { vocabularyById } from "@/data/content";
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

describe("teacher home", () => {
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
    expect(screen.getByText(/Some changes may not be saved\. Keep this tab open/)).toBeTruthy();
    expect(mocks.saveCloud).toHaveBeenCalledTimes(1);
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
