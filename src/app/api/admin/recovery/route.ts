import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isRecoveryAdministrator, recoverySiteOrigin } from "@/lib/recovery-admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const bodySchema = z.object({ email: z.string().trim().email().max(254), expectedUserId: z.string().min(1).max(128) }).strict();

/** The returned link is a bearer credential: never log it or cache the response. */
export async function POST(request: Request) {
  const origin = recoverySiteOrigin();
  if (!origin || request.headers.get("origin") !== origin) {
    return NextResponse.json({ message: "Recovery is unavailable. Check the administrator configuration." }, { status: 403, headers });
  }

  const client = await createSupabaseServerClient();
  if (!client) return NextResponse.json({ message: "Recovery is not configured." }, { status: 503, headers });
  let userId: string | undefined;
  try {
    const { data, error } = await client.auth.getUser();
    if (!error) userId = data.user?.id;
  } catch { /* Deny without exposing authentication errors. */ }
  if (!isRecoveryAdministrator(userId)) {
    return NextResponse.json({ message: "Not authorized." }, { status: 403, headers });
  }

  const length = Number(request.headers.get("content-length") || 0);
  if (length > 4096) return NextResponse.json({ message: "Invalid request." }, { status: 400, headers });
  let parsed: z.infer<typeof bodySchema>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new Error("Request too large");
    parsed = bodySchema.parse(JSON.parse(raw));
  } catch { return NextResponse.json({ message: "Enter a valid teacher email." }, { status: 400, headers }); }
  // This ID is a race guard only; authorization is always based on getUser().
  if (parsed.expectedUserId !== userId) return NextResponse.json({ message: "Your account changed. Please sign in again." }, { status: 409, headers });

  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!secret || !projectUrl) return NextResponse.json({ message: "Recovery is not configured. Contact the site owner." }, { status: 503, headers });

  try {
    const admin = createClient(projectUrl, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email: parsed.email,
      options: { redirectTo: `${origin}/reset-password` },
    });
    const token = data?.properties?.hashed_token;
    if (error || !token || !/^[A-Za-z0-9_-]{20,256}$/.test(token)) throw new Error("Recovery request failed");
    // A URL fragment is not sent in the HTTP request or server access logs.
    const link = `${origin}/reset-password#token_hash=${encodeURIComponent(token)}`;
    return NextResponse.json({ link }, { headers });
  } catch {
    // No provider error, email address, generated URL, or token in logs/responses.
    return NextResponse.json({ message: "Could not create a recovery link. Check the account and try again." }, { status: 400, headers });
  }
}
