import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClient, cookieGet } = vi.hoisted(() => ({ createClient: vi.fn(), cookieGet: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: createClient }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: cookieGet })) }));
import { POST } from "./route";

const submissionId = "2a9ea3fa-e796-4dfc-a5ac-19f4a5c92d60";
const visitorId = "2c888c2f-5bc3-42f4-a7e3-7b59a2de0f9d";
const payload = { submissionId, message: "Please add a nature word list.", language: "en", pagePath: "/" };
function request(body: unknown = payload, headers: Record<string, string> = {}) {
  return new Request("https://wordcraft.example/api/feedback", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
}

beforeEach(() => {
  createClient.mockReset();
  cookieGet.mockReset();
});

describe("online feedback", () => {
  it("accepts guest feedback through the private submission function and sets an opaque visitor cookie", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    createClient.mockResolvedValue({ rpc });
    const response = await POST(request({ ...payload, contact: " teacher@example.com " }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("submit_feedback", expect.objectContaining({
      p_submission_id: submissionId, p_message: payload.message, p_contact: "teacher@example.com", p_language: "en", p_page_path: "/",
      p_visitor_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    }));
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(response.headers.get("set-cookie")).toContain("SameSite=lax");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("reuses the visitor cookie and preserves the submission ID for idempotent retries", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    cookieGet.mockReturnValue({ value: visitorId });
    createClient.mockResolvedValue({ rpc });
    await POST(request());
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith("submit_feedback", expect.objectContaining({ p_visitor_id: visitorId, p_submission_id: submissionId }));
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("accepts Chinese feedback without trusting a client-supplied owner", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    createClient.mockResolvedValue({ rpc });
    const response = await POST(request({ ...payload, message: " 想增加动物词表 ", language: "zh", pagePath: "/zh", userId: "someone-else" }));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("submit_feedback", {
      p_submission_id: submissionId, p_message: "想增加动物词表", p_contact: null,
      p_language: "zh", p_page_path: "/zh", p_visitor_id: expect.any(String),
    });
  });

  it("rejects invalid content, paths, IDs and excessive lengths before reaching storage", async () => {
    for (const invalid of [null, [], { ...payload, message: " " }, { ...payload, message: "a".repeat(3001) }, { ...payload, message: "hello\0world" }, { ...payload, contact: "a".repeat(255) }, { ...payload, language: "fr" }, { ...payload, pagePath: "https://evil.example/" }, { ...payload, submissionId: "invalid" }]) {
      expect((await POST(request(invalid))).status).toBe(400);
    }
    expect(createClient).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON and oversized requests", async () => {
    expect((await POST(new Request("https://wordcraft.example/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" }))).status).toBe(400);
    expect((await POST(request(payload, { "content-length": "16385" }))).status).toBe(413);
    expect((await POST(request({ padding: "a".repeat(16385) }))).status).toBe(413);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests and form submissions", async () => {
    expect((await POST(request(payload, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await POST(request(payload, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await POST(request(payload, { "Content-Type": "text/plain" }))).status).toBe(400);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("accepts a matching Origin and surfaces shared database limits", async () => {
    createClient.mockResolvedValue({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "P0001", message: "feedback_rate_limited" } }) });
    const response = await POST(request(payload, { origin: "https://wordcraft.example" }));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ ok: false, error: "rate_limited" });
  });

  it("returns a generic unavailable error without leaking database details", async () => {
    createClient.mockResolvedValue({ rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "sensitive database details" } }) });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: "unavailable" });
    createClient.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(503);
    createClient.mockRejectedValue(new Error("network"));
    expect((await POST(request())).status).toBe(503);
  });
});
