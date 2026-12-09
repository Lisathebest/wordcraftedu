import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { POST } from "./route";

const services = vi.hoisted(() => ({ getUser: vi.fn(), put: vi.fn(), client: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: services.client }));
vi.mock("@vercel/blob", () => ({ put: services.put }));
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString("base64");

const network = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  return { ...actual, default: { ...actual, lookup: network.lookup }, lookup: network.lookup };
});
vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:https")>();
  return { ...actual, default: { ...actual, get: network.get }, get: network.get };
});

function request() {
  return new Request("http://localhost/api/generate-illustration", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ word: "compass", translation: "direction finder", expectedUserId: "teacher-1" }),
  });
}

beforeEach(() => {
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-blob-token");
  services.client.mockResolvedValue({ auth: { getUser: services.getUser }, rpc: services.rpc });
  services.getUser.mockResolvedValue({ data: { user: { id: "teacher-1" } }, error: null });
  services.rpc.mockResolvedValue({ data: true, error: null });
  services.put.mockResolvedValue({ url: "https://example.public.blob.vercel-storage.com/image.png" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("illustration generation route", () => {
  it("rejects unauthenticated requests before making paid calls", async () => {
    services.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await POST(request())).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(services.put).not.toHaveBeenCalled();
  });

  it("rejects a changed account before reserving quota or generating", async () => {
    services.getUser.mockResolvedValue({ data: { user: { id: "teacher-2" } }, error: null });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(services.rpc).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(services.put).not.toHaveBeenCalled();
  });

  it("does not generate when Blob is not configured", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await POST(request())).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not call the provider when the daily quota is exhausted", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    services.rpc.mockResolvedValue({ data: false, error: null });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await POST(request())).status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(services.rpc).toHaveBeenCalledWith("consume_illustration_quota");
  });

  it("fails closed if quota cannot be checked", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    services.rpc.mockResolvedValue({ data: null, error: { message: "RPC error" } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await POST(request())).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports Blob upload failures rather than returning a temporary provider URL", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ b64_json: png }] }))));
    services.put.mockRejectedValue(new Error("secret backend failure"));
    const response = await POST(request());
    expect(response.status).toBe(502);
    const result = await response.json();
    expect(result.message).toContain("could not be saved");
    expect(JSON.stringify(result)).not.toContain("secret backend failure");
  });

  it("uses the configured key with gpt-image-2 at the supplied image endpoint", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ b64_json: png }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();
    const [url, options] = fetchMock.mock.calls[0];
    const body = JSON.parse(options.body);

    expect(url).toBe("https://aiapi.swy168.com/v1/images/generations");
    expect(options.headers.Authorization).toBe("Bearer test-key");
    expect(body).toMatchObject({ model: "gpt-image-2", size: "1024x1024" });
    expect(body.prompt).toContain("do not add animal anatomy");
    expect(result).toMatchObject({ image: "https://example.public.blob.vercel-storage.com/image.png", source: "ai", provider: "swy", model: "gpt-image-2" });
    expect(services.put).toHaveBeenCalledWith(expect.stringMatching(/^wordcraft\/illustrations\/.+\.png$/), Buffer.from(png, "base64"), expect.objectContaining({ access: "public", contentType: "image/png" }));
  });

  it("keeps the pending placeholder if the provider fails", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    const fetchMock = vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await POST(request());
    const result = await response.json();
    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ source: "fallback", image: "/illustration-studio/pending-word.svg" });
    expect(result.message).toContain("HTTP 503");
  });

  it("downloads a provider CDN image into durable blob storage", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ url: "https://cdn.example.com/image.png" }] }))));
    network.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    network.get.mockImplementation((_url, options, onResponse) => {
      const pinned = vi.fn();
      options.lookup("cdn.example.com", { all: false }, pinned);
      expect(pinned).toHaveBeenCalledWith(null, "8.8.8.8", 4);
      const request = new EventEmitter();
      const response = Object.assign(new PassThrough(), { statusCode: 200, headers: { "content-type": "image/png" } });
      queueMicrotask(() => { onResponse(response); response.end(Buffer.from(png, "base64")); });
      return request;
    });

    const response = await POST(request());
    expect(await response.json()).toMatchObject({ source: "ai", image: "https://example.public.blob.vercel-storage.com/image.png" });
  });

  it("refuses provider URLs resolving to private addresses", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ url: "https://internal.example/image.png" }] }))));
    network.lookup.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);

    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(network.get).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({ source: "fallback" });
  });

  it("refuses provider responses that are not images", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ url: "https://cdn.example.com/image" }] }))));
    network.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    network.get.mockImplementation((_url, _options, onResponse) => {
      const request = new EventEmitter();
      const response = Object.assign(new PassThrough(), { statusCode: 200, headers: { "content-type": "text/html" } });
      queueMicrotask(() => onResponse(response));
      return request;
    });

    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ source: "fallback" });
  });

  it("rejects oversized base64 images before sending a response", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    const encoded = Buffer.alloc(3 * 1024 * 1024 + 1).toString("base64");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ b64_json: encoded }] }))));

    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ source: "fallback", message: expect.stringContaining("too large") });
  });

  it("rejects malformed base64 image data", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ b64_json: "not base64!" }] }))));

    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ source: "fallback", message: expect.stringContaining("invalid image") });
  });

  it("rejects oversized CDN images", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ url: "https://cdn.example.com/image" }] }))));
    network.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    network.get.mockImplementation((_url, _options, onResponse) => {
      const request = new EventEmitter();
      const response = Object.assign(new PassThrough(), { statusCode: 200, headers: { "content-type": "image/png", "content-length": String(3 * 1024 * 1024 + 1) } });
      queueMicrotask(() => onResponse(response));
      return request;
    });

    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ source: "fallback", message: expect.stringContaining("too large") });
  });

  it("does not retry a rejected key and surfaces the provider message", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "stale-key");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "invalid api key" } }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ source: "fallback", image: "/illustration-studio/pending-word.svg" });
    expect(result.message).toContain("HTTP 401");
    expect(result.message).toContain("invalid api key");
  });

  it("does not call a paid image endpoint when no key is configured", async () => {
    vi.stubEnv("SWY_IMAGE_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.source).toBe("demo");
  });
});
