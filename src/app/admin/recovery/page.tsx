import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isRecoveryAdministrator, recoverySiteOrigin } from "@/lib/recovery-admin";
import { RecoveryLinkForm } from "./recovery-link-form";

export const metadata: Metadata = { title: "Account recovery · Wordcraft", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default async function AdministratorRecoveryPage() {
  const client = await createSupabaseServerClient();
  if (!client) notFound();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) notFound();
  if (!process.env.WORDCRAFT_ADMIN_USER_ID?.trim()) {
    return <main className="app-shell"><section className="panel"><h1>Account recovery is not configured</h1><p>Please contact the site owner.</p></section></main>;
  }
  if (!isRecoveryAdministrator(data.user.id)) notFound();
  const configured = Boolean(recoverySiteOrigin() && process.env.SUPABASE_SECRET_KEY?.trim());
  return <main className="app-shell"><RecoveryLinkForm adminUserId={data.user.id} configured={configured} /></main>;
}
