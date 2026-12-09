import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const { getUser, generateLink, createServerClient, createAdmin } = vi.hoisted(() => ({
  getUser: vi.fn(), generateLink: vi.fn(), createServerClient: vi.fn(), createAdmin: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: createServerClient }));
vi.mock("@supabase/supabase-js", () => ({ createClient: createAdmin }));

function request(body: unknown = { email: "teacher@example.test", expectedUserId: "admin-id" }, origin = "https://school.example") {
  return new Request("https://school.example/api/admin/recovery", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
}
beforeEach(() => {
  vi.stubEnv("WORDCRAFT_SITE_ORIGIN", "https://school.example");
  vi.stubEnv("WORDCRAFT_ADMIN_USER_ID", "admin-id");
  vi.stubEnv("SUPABASE_SECRET_KEY", "server-secret");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example");
  createServerClient.mockReset().mockResolvedValue({ auth: { getUser } });
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "admin-id" } }, error: null });
  generateLink.mockReset().mockResolvedValue({ data: { properties: { hashed_token: "abcdef0123456789abcdef0123456789" } }, error: null });
  createAdmin.mockReset().mockReturnValue({ auth: { admin: { generateLink } } });
});
afterEach(() => vi.unstubAllEnvs());

describe("administrator recovery links", () => {
  it("rejects cross-origin, absent, and untrusted origins before accessing the admin API", async () => {
    expect((await POST(request(undefined, "https://attacker.example"))).status).toBe(403);
    const noOrigin = new Request("https://school.example/api/admin/recovery", { method: "POST", body: "{}" });
    expect((await POST(noOrigin)).status).toBe(403);
    expect(createAdmin).not.toHaveBeenCalled();
  });
  it("rejects an ordinary teacher and does not create a link or enumerate email", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "teacher-id" } }, error: null });
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: "Not authorized." });
    expect(createAdmin).not.toHaveBeenCalled();
  });
  it("rejects a changed signed-in account", async () => {
    const response = await POST(request({ email: "teacher@example.test", expectedUserId: "old-account" }));
    expect(response.status).toBe(409);
    expect(createAdmin).not.toHaveBeenCalled();
  });
  it("creates an uncached recovery link with the token in the fragment", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await response.json()).toEqual({ link: "https://school.example/reset-password#token_hash=abcdef0123456789abcdef0123456789" });
    expect(generateLink).toHaveBeenCalledWith({ type: "recovery", email: "teacher@example.test", options: { redirectTo: "https://school.example/reset-password" } });
  });
  it("returns a generic error without leaking provider messages or credentials", async () => {
    generateLink.mockResolvedValue({ data: null, error: { message: "secret provider diagnostic" } });
    const response = await POST(request());
    const output = await response.text();
    expect(response.status).toBe(400);
    expect(output).not.toContain("secret");
    expect(output).not.toContain("teacher@example.test");
  });
  it("fails closed when the administrator or site configuration is missing", async () => {
    vi.stubEnv("WORDCRAFT_ADMIN_USER_ID", "");
    expect((await POST(request())).status).toBe(403);
    vi.stubEnv("WORDCRAFT_SITE_ORIGIN", "https://school.example/unsafe-path");
    expect((await POST(request())).status).toBe(403);
    expect(createAdmin).not.toHaveBeenCalled();
  });
});
