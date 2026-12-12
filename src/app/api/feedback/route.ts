import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const CACHE_HEADERS = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 16_384;
const VISITOR_COOKIE = "wordcraft_feedback_visitor";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Feedback = {
  submissionId: string;
  message: string;
  contact?: string;
  language: "en" | "zh";
  pagePath: "/" | "/zh";
};

function validFeedback(value: unknown): value is Feedback {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return typeof input.submissionId === "string" && UUID.test(input.submissionId)
    && typeof input.message === "string" && input.message.trim().length >= 1
    && input.message.length <= 3000 && !input.message.includes("\0")
    && (input.contact === undefined || (typeof input.contact === "string" && input.contact.length <= 254 && !input.contact.includes("\0")))
    && (input.language === "en" || input.language === "zh")
    && (input.pagePath === "/" || input.pagePath === "/zh");
}

function failure(error: "invalid" | "rate_limited" | "unavailable" | "origin", status: number) {
  return NextResponse.json({ ok: false, error }, { status, headers: CACHE_HEADERS });
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return failure("origin", 403);
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return failure("invalid", 400);
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY_BYTES) return failure("invalid", 413);
  let input: unknown;
  try {
    const body = await request.text();
    if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) return failure("invalid", 413);
    input = JSON.parse(body);
  } catch { return failure("invalid", 400); }
  if (!validFeedback(input)) return failure("invalid", 400);

  try {
    const client = await createSupabaseServerClient();
    if (!client) return failure("unavailable", 503);
    const cookieStore = await cookies();
    const cookie = cookieStore.get(VISITOR_COOKIE)?.value;
    const visitorId = cookie && UUID.test(cookie) ? cookie : randomUUID();

    // Identity and limits are enforced inside the database function using
    // auth.uid(). No owner ID or service-role credential comes from this route.
    const { data, error } = await client.rpc("submit_feedback", {
      p_submission_id: input.submissionId,
      p_message: input.message.trim(),
      p_contact: input.contact?.trim() || null,
      p_language: input.language,
      p_page_path: input.pagePath,
      p_visitor_id: visitorId,
    });
    const response = error?.message === "feedback_rate_limited"
      ? failure("rate_limited", 429)
      : error?.code === "22023"
        ? failure("invalid", 400)
        : error || data !== true
          ? failure("unavailable", 503)
          : NextResponse.json({ ok: true }, { headers: CACHE_HEADERS });
    if (cookie !== visitorId) response.cookies.set(VISITOR_COOKIE, visitorId, {
      httpOnly: true,
      sameSite: "lax",
      secure: new URL(request.url).protocol === "https:",
      path: "/api/feedback",
      maxAge: 60 * 60 * 24 * 30,
    });
    return response;
  } catch { return failure("unavailable", 503); }
}
