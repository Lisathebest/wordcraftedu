import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const MAX_BODY_CHARACTERS = 2_000_000;
const CACHE_HEADERS = { "Cache-Control": "no-store" };

function validWord(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const word = value as Record<string, unknown>;
  if (typeof word.id !== "string" || !word.id || word.id.length > 100 || typeof word.word !== "string" || !word.word || word.word.length > 200 || typeof word.image !== "string" || word.image.length > 8192) return false;
  if (!Array.isArray(word.collocations) || word.collocations.length !== 3 || word.collocations.some((item) => typeof item !== "string")) return false;
  // Preserve old external links, even if the original image could not be migrated.
  if (word.image && !word.image.startsWith("/")) {
    try {
      const image = new URL(word.image);
      if (image.protocol !== "https:" && image.protocol !== "http:") return false;
    } catch { return false; }
  }
  return true;
}

function validData(value: unknown): value is { words: unknown[]; folders: unknown[] } {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  if (!Array.isArray(data.words) || data.words.length > 1000 || !data.words.every(validWord) || !Array.isArray(data.folders) || data.folders.length > 40) return false;
  return data.folders.every((value) => {
    if (!value || typeof value !== "object") return false;
    const folder = value as Record<string, unknown>;
    return typeof folder.id === "string" && typeof folder.name === "string" && Array.isArray(folder.words) && folder.words.length <= 120 && folder.words.every(validWord);
  });
}

async function authenticatedClient() {
  const client = await createSupabaseServerClient();
  if (!client) return { error: NextResponse.json({ message: "Cloud storage is not configured yet." }, { status: 503, headers: CACHE_HEADERS }) };
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return { error: NextResponse.json({ message: "Please sign in to access your library." }, { status: 401, headers: CACHE_HEADERS }) };
  return { client, user };
}

export async function GET(request: Request) {
  const auth = await authenticatedClient();
  if (auth.error) return auth.error;
  // The verified session is the sole authority; this header only detects an
  // in-flight request whose browser session changed to a different teacher.
  if (request.headers.get("X-Wordcraft-User-Id") !== auth.user.id) {
    return NextResponse.json({ message: "The signed-in account changed. Please reload your library." }, { status: 409, headers: CACHE_HEADERS });
  }
  const { data, error } = await auth.client.from("teacher_studios").select("words, folders, revision").eq("user_id", auth.user.id).maybeSingle();
  if (error) return NextResponse.json({ message: "Could not load your cloud library." }, { status: 500, headers: CACHE_HEADERS });
  return NextResponse.json(data ? { data: { words: data.words, folders: data.folders }, revision: data.revision } : { data: null, revision: null }, { headers: CACHE_HEADERS });
}

export async function PUT(request: Request) {
  const auth = await authenticatedClient();
  if (auth.error) return auth.error;
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY_CHARACTERS) return NextResponse.json({ message: "This library is too large to save." }, { status: 413, headers: CACHE_HEADERS });
  let payload: { data?: unknown; revision?: unknown; expectedUserId?: unknown };
  try {
    const body = await request.text();
    if (body.length > MAX_BODY_CHARACTERS) return NextResponse.json({ message: "This library is too large to save." }, { status: 413, headers: CACHE_HEADERS });
    payload = JSON.parse(body);
  } catch { return NextResponse.json({ message: "Invalid library data." }, { status: 400, headers: CACHE_HEADERS }); }
  if (!payload || typeof payload.expectedUserId !== "string" || payload.expectedUserId !== auth.user.id) {
    return NextResponse.json({ message: "The signed-in account changed. Your previous library was not saved to this account." }, { status: 409, headers: CACHE_HEADERS });
  }
  if (!validData(payload.data) || (payload.revision !== null && (!Number.isSafeInteger(payload.revision) || (payload.revision as number) < 1))) {
    return NextResponse.json({ message: "Invalid library data. Save all images to cloud storage before syncing." }, { status: 400, headers: CACHE_HEADERS });
  }
  const { words, folders } = payload.data;
  const revision = payload.revision as number | null;
  if (revision === null) {
    const { data, error } = await auth.client.from("teacher_studios").insert({ user_id: auth.user.id, words, folders, revision: 1 }).select("revision").maybeSingle();
    if (error?.code === "23505") return NextResponse.json({ message: "Library changed in another session." }, { status: 409, headers: CACHE_HEADERS });
    if (error || !data) return NextResponse.json({ message: "Could not save your cloud library." }, { status: 500, headers: CACHE_HEADERS });
    return NextResponse.json({ revision: data.revision }, { headers: CACHE_HEADERS });
  }
  const { data, error } = await auth.client.from("teacher_studios").update({ words, folders, revision: revision + 1 }).eq("user_id", auth.user.id).eq("revision", revision).select("revision").maybeSingle();
  if (error) return NextResponse.json({ message: "Could not save your cloud library." }, { status: 500, headers: CACHE_HEADERS });
  if (!data) return NextResponse.json({ message: "Library changed in another session." }, { status: 409, headers: CACHE_HEADERS });
  return NextResponse.json({ revision: data.revision }, { headers: CACHE_HEADERS });
}
