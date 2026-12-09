"use client";

import { useState, type FormEvent } from "react";
import styles from "../../teacher-auth.module.css";

/** Only an authorized server route can create a recovery credential. */
export function RecoveryLinkForm({ adminUserId, configured }: { adminUserId: string; configured: boolean }) {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !configured) return;
    setBusy(true); setLink(""); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/recovery", {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), expectedUserId: adminUserId }),
      });
      const result = await response.json() as { link?: string; message?: string };
      if (!response.ok || !result.link) throw new Error(result.message || "Could not create a recovery link.");
      setLink(result.link);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not create a recovery link."); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setNotice("Copied. Share it privately with the teacher."); }
    catch { setNotice("Select the link below to copy it manually."); }
  };
  return <section className={styles.card} aria-labelledby="recovery-admin-title">
    <div className={styles.eyebrow}>Wordcraft · Administrator</div>
    <h1 id="recovery-admin-title" className={styles.title}>Help a teacher reset a password</h1>
    <p className={styles.intro}>Confirm the teacher’s identity first. Create a single-use link and share it with them privately. They will choose their own new password.</p>
    {!configured && <p className={styles.error} role="alert">Account recovery is not configured. Set the server-only recovery settings before using this page.</p>}
    <form className={styles.form} onSubmit={submit}>
      <label className={styles.label}>Teacher’s account email<input className={styles.input} type="email" autoComplete="off" required maxLength={254} value={email} onChange={(event) => { setEmail(event.target.value); setLink(""); setNotice(""); }} /></label>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <button className={styles.button} type="submit" disabled={!configured || busy}>{busy ? "Creating…" : "Create recovery link"}</button>
    </form>
    {link && <div className={styles.form} style={{ marginTop: 20 }}><label className={styles.label}>Single-use recovery link<input className={styles.input} readOnly value={link} onFocus={(event) => event.currentTarget.select()} /></label><p className={styles.help}>Anyone with this link can access the account. Share it only with the teacher, and ask them to use it promptly.</p><button type="button" className={styles.switch} onClick={copy}>Copy link</button>{notice && <p role="status">{notice}</p>}</div>}
    <p className={styles.footer}><a href="/">Back to Wordcraft</a></p>
  </section>;
}
