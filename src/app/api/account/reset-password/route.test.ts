import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const { getUser, updateUser, createServerClient } = vi.hoisted(() => ({ getUser: vi.fn(), updateUser: vi.fn(), createServerClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: createServerClient }));

function request(body: unknown, origin = "https://school.example") {
  return new Request("https://school.example/api/account/reset-password", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
}
beforeEach(() => {
  vi.stubEnv("WORDCRAFT_SITE_ORIGIN", "https://school.example");
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "teacher-1" } }, error: null });
  updateUser.mockReset().mockResolvedValue({ error: null });
  createServerClient.mockReset().mockResolvedValue({ auth: { getUser, updateUser } });
});
afterEach(() => vi.unstubAllEnvs());

describe("setting a new password", () => {
  it("rejects a cross-origin request and never updates the password", async () => {
    expect((await POST(request({ expectedUserId: "teacher-1", password: "safe-password" }, "https://attacker.example"))).status).toBe(403);
    expect(updateUser).not.toHaveBeenCalled();
  });
  it("rejects a session for a different teacher", async () => {
    expect((await POST(request({ expectedUserId: "teacher-2", password: "safe-password" }))).status).toBe(409);
    expect(updateUser).not.toHaveBeenCalled();
  });
  it("only sends a valid password to the verified signed-in account", async () => {
    const response = await POST(request({ expectedUserId: "teacher-1", password: "safe-password" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(updateUser).toHaveBeenCalledWith({ password: "safe-password" });
    expect(await response.json()).toEqual({ success: true });
  });
  it("does not leak provider errors, the password, or a missing session", async () => {
    updateUser.mockResolvedValue({ error: { message: "secret provider diagnostic" } });
    const response = await POST(request({ expectedUserId: "teacher-1", password: "safe-password" }));
    const result = await response.text();
    expect(result).not.toContain("secret");
    expect(result).not.toContain("safe-password");
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await POST(request({ expectedUserId: "teacher-1", password: "safe-password" }))).status).toBe(401);
  });
});
