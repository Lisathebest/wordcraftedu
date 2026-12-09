import { NextResponse } from "next/server";
import { z } from "zod";
import { recoverySiteOrigin } from "@/lib/recovery-admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const schema = z.object({ password: z.string().min(8).max(128), expectedUserId: z.string().min(1).max(128) }).strict();

/** Update only the authenticated account whose recovery session was opened. */
export async function POST(request: Request) {
  const origin = recoverySiteOrigin();
  if (!origin || request.headers.get("origin") !== origin) return NextResponse.json({ message: "Password recovery is unavailable." }, { status: 403, headers });
  const client = await createSupabaseServerClient();
  if (!client) return NextResponse.json({ message: "Password recovery is unavailable." }, { status: 503, headers });
  try {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return NextResponse.json({ message: "The recovery session has expired. Ask for a new link." }, { status: 401, headers });
    if (Number(request.headers.get("content-length") || 0) > 4096) return NextResponse.json({ message: "Invalid request." }, { status: 400, headers });
    const body = await request.text();
    if (body.length > 4096) return NextResponse.json({ message: "Invalid request." }, { status: 400, headers });
    const parsed = schema.safeParse(JSON.parse(body));
    if (!parsed.success) return NextResponse.json({ message: "Choose a password with at least 8 characters." }, { status: 400, headers });
    if (parsed.data.expectedUserId !== data.user.id) return NextResponse.json({ message: "Your account changed. Open a new recovery link." }, { status: 409, headers });
    const result = await client.auth.updateUser({ password: parsed.data.password });
    if (result.error) return NextResponse.json({ message: "Could not change the password. Try again or ask for a new link." }, { status: 400, headers });
    return NextResponse.json({ success: true }, { headers });
  } catch {
    return NextResponse.json({ message: "Could not change the password. Try again or ask for a new link." }, { status: 400, headers });
  }
}
