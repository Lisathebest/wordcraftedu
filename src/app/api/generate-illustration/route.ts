import { NextResponse } from "next/server";
import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";
import { PENDING_WORD_IMAGE } from "@/lib/illustration";
import { buildIllustrationPrompt } from "@/lib/illustration-prompt";
import { storeIllustration } from "@/lib/blob-illustration";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 180;

const fallbackImage = PENDING_WORD_IMAGE;

type ImageResult = { b64_json?: string | null; url?: string | null };
type ImagePayload = { data?: ImageResult[] };
const IMAGE_API_BASE_URL = (process.env.SWY_IMAGE_BASE_URL?.trim() || "https://aiapi.swy168.com/v1").replace(/\/+$/, "");
const IMAGE_MODEL = process.env.SWY_IMAGE_MODEL?.trim() || "gpt-image-2";
// Leave room inside the 180 s route limit for authentication, quota and upload.
const IMAGE_REQUEST_TIMEOUT_MS = 150000;
const IMAGE_DOWNLOAD_TIMEOUT_MS = 8000;
const IMAGE_DNS_TIMEOUT_MS = 4000;
// A 3 MiB image becomes at most 4 MiB as base64, leaving room for JSON
// metadata below the deployment's 4.5 MB response limit.
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const IMAGE_TOO_LARGE = "Image provider returned an image that is too large to save. Please try again.";

// The provider can return a CDN URL. Resolve and pin a public address so a
// malicious response cannot reach internal services, including via DNS rebinding.
const blockedAddresses = new BlockList();
for (const [network, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blockedAddresses.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) blockedAddresses.addSubnet(network, prefix, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

function isPublicAddress(address: string, family: number) {
  if (family === 4) return isIP(address) === 4 && !blockedAddresses.check(address, "ipv4");
  return family === 6 && isIP(address) === 6 && globalV6.check(address, "ipv6") && !blockedAddresses.check(address, "ipv6");
}

async function downloadProviderImage(rawUrl: string): Promise<string> {
  let url: URL;
  if (rawUrl.length > 8192) throw new Error("Image provider returned an invalid image URL.");
  try { url = new URL(rawUrl); } catch { throw new Error("Image provider returned an invalid image URL."); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Image provider returned an unsafe image URL.");
  }
  let dnsTimer: ReturnType<typeof setTimeout> | undefined;
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true }),
    new Promise<never>((_, reject) => { dnsTimer = setTimeout(() => reject(new Error("Image provider's image lookup timed out.")), IMAGE_DNS_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(dnsTimer));
  const selected = addresses.find(({ address, family }) => isPublicAddress(address, family));
  if (!selected) throw new Error("Image provider returned an unsafe image URL.");

  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("Image provider's image could not be downloaded safely."));
    const request = get(url, {
      lookup: (_hostname, options, callback) => {
        if (typeof options === "object" && options.all) callback(null, [selected]);
        else callback(null, selected.address, selected.family);
      },
      signal: AbortSignal.timeout(IMAGE_DOWNLOAD_TIMEOUT_MS),
    }, (response) => {
      const type = response.headers["content-type"]?.split(";")[0].trim().toLowerCase();
      if (response.statusCode !== 200 || !type || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(type)) {
        response.destroy();
        fail();
        return;
      }
      const contentLength = Number(response.headers["content-length"]);
      if (contentLength > MAX_IMAGE_BYTES) {
        response.destroy();
        reject(new Error(IMAGE_TOO_LARGE));
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      response.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > MAX_IMAGE_BYTES) { response.destroy(); reject(new Error(IMAGE_TOO_LARGE)); return; }
        chunks.push(chunk);
      });
      response.on("end", () => length ? resolve(`data:${type};base64,${Buffer.concat(chunks).toString("base64")}`) : fail());
      response.on("error", fail);
      response.on("aborted", fail);
    });
    request.on("error", fail);
  });
}

function cleanWord(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/[^a-zA-Z0-9 '\u2019-]/g, "").slice(0, 80) : "";
}

function cleanTranslation(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/[\r\n]/g, " ").slice(0, 120) : "";
}

async function imageFromPayload(payload: ImagePayload) {
  const generated = payload.data?.[0];
  if (generated?.b64_json) {
    const value = generated.b64_json;
    const match = value.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.*)$/i);
    const encoded = match ? match[2] : value;
    if (/^data:/i.test(value) && !match) throw new Error("Image provider returned an unsupported image format.");
    if (encoded.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || Buffer.byteLength(encoded, "base64") > MAX_IMAGE_BYTES) throw new Error(IMAGE_TOO_LARGE);
    if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error("Image provider returned an invalid image.");
    return { image: match ? value : `data:image/png;base64,${encoded}` };
  }
  if (generated?.url) return { image: await downloadProviderImage(generated.url), shareImage: generated.url };
  throw new Error("Image provider returned no usable image (check its response format).");
}

/** Read the provider's own error message so the 401 is actionable instead of opaque. */
async function providerErrorDetail(response: Response) {
  try {
    const text = (await response.text()).trim();
    if (!text) return "";
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      const nested = typeof parsed.error === "string" ? parsed.error : parsed.error?.message;
      return (nested || parsed.message || text).replace(/\s+/g, " ").slice(0, 300);
    } catch {
      return text.replace(/\s+/g, " ").slice(0, 300);
    }
  } catch {
    return "";
  }
}

async function generateImage(word: string, translation: string, apiKey: string) {
  const body = JSON.stringify({
    model: IMAGE_MODEL,
    prompt: buildIllustrationPrompt(word, translation),
    size: "1024x1024",
  });

  const response = await fetch(`${IMAGE_API_BASE_URL}/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS),
  });

  if (response.ok) return imageFromPayload(await response.json() as ImagePayload);

  const detail = (await providerErrorDetail(response)).replaceAll(apiKey, "[redacted]");
  if (response.status === 401 || response.status === 403) {
    const hint = response.status === 401
      ? "The image key was rejected (HTTP 401). Check SWY_IMAGE_API_KEY in the deployment environment."
      : `The image key cannot use ${IMAGE_MODEL} (HTTP 403). Check model access.`;
    throw new Error(`${hint}${detail ? ` Provider said: ${detail}` : ""}`);
  }
  throw new Error(`Image provider rejected the request (HTTP ${response.status}).${detail ? ` Provider said: ${detail}` : ""}`);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ message: "Invalid request origin." }, { status: 403 });

  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ message: "Teacher accounts are not configured." }, { status: 503 });
  let user;
  try {
    const result = await supabase.auth.getUser();
    if (result.error || !result.data.user) return NextResponse.json({ message: "Sign in to draw illustrations." }, { status: 401 });
    user = result.data.user;
  } catch {
    return NextResponse.json({ message: "Could not verify your sign-in. Please try again." }, { status: 503 });
  }
  if (!user.id) return NextResponse.json({ message: "Sign in to draw illustrations." }, { status: 401 });
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) return NextResponse.json({ message: "Image storage is not configured. Set up a public Vercel Blob store." }, { status: 503 });

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const input = (body && typeof body === "object" ? body : {}) as { word?: unknown; translation?: unknown; expectedUserId?: unknown };
  // The cookie can change while a request is queued. The client-supplied ID
  // is only a race guard; identity always comes from the verified session.
  if (input.expectedUserId !== user.id) return NextResponse.json({ message: "Your account changed. Please retry." }, { status: 409 });
  const word = cleanWord(input.word);
  const translation = cleanTranslation(input.translation);
  if (!word) return NextResponse.json({ error: "A vocabulary word is required." }, { status: 400 });

  const apiKey = process.env.SWY_IMAGE_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ image: fallbackImage, source: "demo", message: "No image provider is configured. Add SWY_IMAGE_API_KEY to generate this word's illustration." }, { status: 503 });
  }

  // Reserve a quota slot atomically before calling the paid image provider.
  // A failed provider call still consumes its slot because a charge may apply.
  try {
    const { data, error } = await supabase.rpc("consume_illustration_quota");
    if (error) return NextResponse.json({ message: "Could not check the illustration limit. Please try again later." }, { status: 503 });
    if (data !== true) return NextResponse.json({ message: "Today's illustration limit has been reached. Please try again tomorrow (UTC)." }, { status: 429 });
  } catch {
    return NextResponse.json({ message: "Could not check the illustration limit. Please try again later." }, { status: 503 });
  }

  try {
    const generated = await generateImage(word, translation, apiKey);
    let image: string;
    try { image = await storeIllustration(generated.image); }
    catch {
      return NextResponse.json({ image: fallbackImage, source: "fallback", message: "The illustration was drawn but could not be saved to image storage. Please try again." }, { status: 502 });
    }
    return NextResponse.json({ image, source: "ai", provider: "swy", model: IMAGE_MODEL });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown provider error";
    console.error("Illustration generation failed", { detail, baseUrl: IMAGE_API_BASE_URL, model: IMAGE_MODEL });
    const message = detail.startsWith("Image provider") || detail.startsWith("The image key")
      ? detail
      : "Could not reach the image provider. Check the Vercel function logs and try again.";
    return NextResponse.json({ image: fallbackImage, source: "fallback", message }, { status: 502 });
  }
}
