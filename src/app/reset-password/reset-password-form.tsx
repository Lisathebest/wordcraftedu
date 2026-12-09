"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import styles from "../teacher-auth.module.css";

type RecoveryState = { kind: "checking" } | { kind: "ready"; userId: string } | { kind: "invalid" } | { kind: "done" };

export function ResetPasswordForm() {
  const [state, setState] = useState<RecoveryState>({ kind: "checking" });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const verification = useRef<Promise<string | null> | null>(null);

  useEffect(() => {
    let active = true;
    // Store the single verification promise so Strict Mode does not consume
    // a single-use token twice. Remove the credential from the address bar.
    if (!verification.current) {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const token = fragment.get("token_hash");
      window.history.replaceState(window.history.state, "", window.location.pathname);
      const client = createSupabaseBrowserClient();
      verification.current = client && token && /^[A-Za-z0-9_-]{20,256}$/.test(token)
        ? client.auth.verifyOtp({ token_hash: token, type: "recovery" }).then(({ data, error }) => error ? null : data.session?.user?.id || null).catch(() => null)
        : Promise.resolve(null);
    }
    void verification.current.then((userId) => { if (active) setState(userId ? { kind: "ready", userId } : { kind: "invalid" }); });
    return () => { active = false; };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || state.kind !== "ready") return;
    if (password !== confirmation) { setError("The passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/account/reset-password", {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, expectedUserId: state.userId }),
      });
      if (!response.ok) throw new Error("Could not change the password. Try again or ask for a new link.");
      setPassword(""); setConfirmation("");
      // A password recovery should end other sessions too. A failure here does
      // not undo the password change, and existing JWTs may live until expiry.
      try { await createSupabaseBrowserClient()?.auth.signOut({ scope: "global" }); } catch { /* The password was already changed. */ }
      setState({ kind: "done" });
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not change the password."); }
    finally { setBusy(false); }
  };

  return <section className={styles.card} aria-labelledby="reset-password-title">
    <div className={styles.eyebrow}>Wordcraft · Teacher account</div>
    <h1 id="reset-password-title" className={styles.title}>Set a new password</h1>
    {state.kind === "checking" && <p role="status">Checking your recovery link…</p>}
    {state.kind === "invalid" && <p role="alert">This recovery link is invalid or has expired. Ask your administrator for a new link.</p>}
    {state.kind === "done" && <p role="status">Your password has been changed. <a href="/">Return to sign in</a>.</p>}
    {state.kind === "ready" && <form className={styles.form} onSubmit={submit}>
      <p className={styles.intro}>Choose a password for your account. Your administrator cannot see it.</p>
      <label className={styles.label}>New password<input className={styles.input} type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <label className={styles.label}>Confirm new password<input className={styles.input} type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <button className={styles.button} disabled={busy} type="submit">{busy ? "Saving…" : "Save new password"}</button>
    </form>}
  </section>;
}
