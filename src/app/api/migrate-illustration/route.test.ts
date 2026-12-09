import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const services = vi.hoisted(() => ({ getUser: vi.fn(), client: vi.fn(), put: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: services.client }));
vi.mock("@vercel/blob", () => ({ put: services.put }));

const png = `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString("base64")}`;
function request(image: string) {
  return new Request("http://localhost/api/migrate-illustration", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image, expectedUserId: "teacher-1" }) });
}

beforeEach(() => {
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-token");
  services.client.mockResolvedValue({ auth: { getUser: services.getUser }, rpc: services.rpc });
  services.getUser.mockResolvedValue({ data: { user: { id: "teacher-1" } }, error: null });
  services.rpc.mockResolvedValue({ data: true, error: null });
  services.put.mockResolvedValue({ url: "https://example.public.blob.vercel-storage.com/test.png" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("migrating an existing illustration", () => {
  it("uploads an authenticated teacher's saved image", async () => {
    const response = await POST(request(png));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ image: "https://example.public.blob.vercel-storage.com/test.png" });
    expect(services.put).toHaveBeenCalledWith(expect.stringMatching(/^wordcraft\/illustrations\/.+\.png$/), expect.any(Buffer), expect.objectContaining({ access: "public", contentType: "image/png" }));
  });

  it("rejects external URLs without fetching them", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await POST(request("http://127.0.0.1/private"));
    expect(response.status).toBe(400);
    expect(services.put).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("does not upload when the teacher is not signed in", async () => {
    services.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await POST(request(png))).status).toBe(401);
    expect(services.put).not.toHaveBeenCalled();
  });

  it("does not import the previous teacher's image into the current account", async () => {
    services.getUser.mockResolvedValue({ data: { user: { id: "teacher-2" } }, error: null });
    expect((await POST(request(png))).status).toBe(409);
    expect(services.rpc).not.toHaveBeenCalled();
    expect(services.put).not.toHaveBeenCalled();
  });

  it("does not upload when the daily import limit is exhausted", async () => {
    services.rpc.mockResolvedValue({ data: false, error: null });
    expect((await POST(request(png))).status).toBe(429);
    expect(services.put).not.toHaveBeenCalled();
    expect(services.rpc).toHaveBeenCalledWith("consume_illustration_migration_quota");
  });

  it("fails closed when the import quota cannot be checked", async () => {
    services.rpc.mockResolvedValue({ data: null, error: { message: "RPC error" } });
    expect((await POST(request(png))).status).toBe(503);
    expect(services.put).not.toHaveBeenCalled();
  });

  it("rejects non-image content disguised as image data", async () => {
    const response = await POST(request(`data:image/png;base64,${Buffer.from("not-an-image").toString("base64")}`));
    expect(response.status).toBe(400);
    expect(services.put).not.toHaveBeenCalled();
  });
});
