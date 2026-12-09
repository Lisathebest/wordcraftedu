/** The configured ID is a Supabase user ID, not editable user metadata. */
export function isRecoveryAdministrator(userId: string | undefined): boolean {
  const administrator = process.env.WORDCRAFT_ADMIN_USER_ID?.trim();
  return Boolean(administrator && userId && administrator === userId);
}

/** Never build a recovery link from an untrusted Host or request body. */
export function recoverySiteOrigin(): string | null {
  const configured = process.env.WORDCRAFT_SITE_ORIGIN?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    const localDevelopment = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !localDevelopment) return null;
    return url.origin;
  } catch { return null; }
}
