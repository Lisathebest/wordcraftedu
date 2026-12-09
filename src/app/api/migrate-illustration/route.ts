import { NextResponse } from "next/server";
import { decodeIllustrationData, storeIllustration } from "@/lib/blob-illustration";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Import a browser-stored image; external URLs are never fetched here. */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ message: "Invalid request origin." }, { status: 403 });
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ message: "Teacher accounts are not configured." }, { status: 503 });
  let currentUserId: string;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return NextResponse.json({ message: "Sign in to save illustrations." }, { status: 401 });
    currentUserId = data.user.id;
  } catch {
    return NextResponse.json({ message: "Could not verify your sign-in. Please try again." }, { status: 503 });
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) return NextResponse.json({ message: "Image storage is not configured." }, { status: 503 });

  const contentLength = Number(request.headers.get("content-length"));
  if (contentLength > 4_200_000) return NextResponse.json({ message: "Image is too large to save." }, { status: 413 });
  let image: unknown;
  let expectedUserId: unknown;
  try {
    const input = await request.json() as { image?: unknown; expectedUserId?: unknown };
    image = input.image;
    expectedUserId = input.expectedUserId;
  }
  catch { return NextResponse.json({ message: "Invalid image data." }, { status: 400 }); }
  if (expectedUserId !== currentUserId) return NextResponse.json({ message: "Your account changed. Please retry." }, { status: 409 });
  try { decodeIllustrationData(image); }
  catch (error) { return NextResponse.json({ message: error instanceof Error ? error.message : "Invalid image data." }, { status: 400 }); }
  try {
    const { data, error } = await supabase.rpc("consume_illustration_migration_quota");
    if (error) return NextResponse.json({ message: "Could not check the image import limit. Please try again later." }, { status: 503 });
    if (data !== true) return NextResponse.json({ message: "Today's image import limit has been reached. Please try again tomorrow (UTC)." }, { status: 429 });
  } catch {
    return NextResponse.json({ message: "Could not check the image import limit. Please try again later." }, { status: 503 });
  }
  try {
    const url = await storeIllustration(image as string);
    return NextResponse.json({ image: url });
  } catch {
    return NextResponse.json({ message: "Could not save the illustration. Please try again." }, { status: 502 });
  }
}
