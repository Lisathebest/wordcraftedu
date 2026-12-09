import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: createClient }));
import { GET, PUT } from "./route";

const fixture = { words: [{ id: "custom-star", word: "star", image: "/illustration-studio/pending-word.svg", collocations: ["star", "a star", "the star"] }], folders: [] };
function getRequest(expectedUserId = "teacher-1") {
  return new Request("http://localhost/api/teacher-studio", { headers: { "X-Wordcraft-User-Id": expectedUserId } });
}
function request(data: unknown, revision: number | null, expectedUserId = "teacher-1") {
  return new Request("http://localhost/api/teacher-studio", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data, revision, expectedUserId }) });
}
function client(userId = "teacher-1") {
  const query = { select: vi.fn(), insert: vi.fn(), update: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() };
  query.select.mockReturnValue(query);
  query.insert.mockReturnValue(query);
  query.update.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({ data: null, error: null });
  return { auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null }) }, from: vi.fn().mockReturnValue(query), query };
}

beforeEach(() => createClient.mockReset());
afterEach(() => vi.restoreAllMocks());

describe("teacher cloud library route", () => {
  it("does not reveal data to a user without a session", async () => {
    const fake = client();
    fake.auth.getUser.mockResolvedValue({ data: { user: null }, error: new Error("no session") } as never);
    createClient.mockResolvedValue(fake);
    expect((await GET(getRequest())).status).toBe(401);
    expect((await PUT(request(fixture, null))).status).toBe(401);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("reads only the authenticated teacher's library", async () => {
    const fake = client("teacher-42");
    fake.query.maybeSingle.mockResolvedValue({ data: { ...fixture, revision: 3 }, error: null });
    createClient.mockResolvedValue(fake);
    const response = await GET(getRequest("teacher-42"));
    expect(fake.query.eq).toHaveBeenCalledWith("user_id", "teacher-42");
    expect(await response.json()).toEqual({ data: fixture, revision: 3 });
  });

  it("does not load a different teacher's library after an account switch", async () => {
    const fake = client("teacher-2");
    createClient.mockResolvedValue(fake);
    const response = await GET(getRequest("teacher-1"));
    expect(response.status).toBe(409);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("refuses inline image data so cloud database cannot silently replace Blob", async () => {
    const fake = client();
    createClient.mockResolvedValue(fake);
    const response = await PUT(request({ ...fixture, words: [{ ...fixture.words[0], image: "data:image/png;base64,aGVsbG8=" }] }, null));
    expect(response.status).toBe(400);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("creates the first library for the signed-in teacher and detects a competing insert", async () => {
    const fake = client("teacher-42");
    fake.query.maybeSingle.mockResolvedValue({ data: null, error: { code: "23505" } });
    createClient.mockResolvedValue(fake);
    const response = await PUT(request(fixture, null, "teacher-42"));
    expect(response.status).toBe(409);
    expect(fake.query.insert).toHaveBeenCalledWith({ user_id: "teacher-42", ...fixture, revision: 1 });
  });

  it("rejects a pending save when the signed-in account has changed", async () => {
    const fake = client("teacher-2");
    createClient.mockResolvedValue(fake);
    const response = await PUT(request(fixture, null, "teacher-1"));
    expect(response.status).toBe(409);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("writes only as the signed-in teacher and detects stale snapshots", async () => {
    const fake = client("teacher-42");
    createClient.mockResolvedValue(fake);
    const response = await PUT(request(fixture, 2, "teacher-42"));
    expect(response.status).toBe(409);
    expect(fake.query.update).toHaveBeenCalledWith({ ...fixture, revision: 3 });
    expect(fake.query.eq).toHaveBeenCalledWith("user_id", "teacher-42");
    expect(fake.query.eq).toHaveBeenCalledWith("revision", 2);
  });
});
