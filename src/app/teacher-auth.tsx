"use client";

import { useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import styles from "./teacher-auth.module.css";

type TeacherAuthProps = { onSignedIn: (user: User) => void };

/** Teacher signup collects a grade, while Supabase manages passwords and sessions. */
export function TeacherAuth({ onSignedIn }: TeacherAuthProps) {
  const [signup, setSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [grade, setGrade] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const client = createSupabaseBrowserClient();
    if (!client) { setError("Teacher accounts are not available yet. Please contact the site administrator."); return; }
    if (signup && !grade.trim()) { setError("Please enter the grade or grades you teach."); return; }
    setBusy(true);
    setError("");
    try {
      const result = signup
        ? await client.auth.signUp({ email: email.trim(), password, options: { data: { teaching_grade: grade.trim() } } })
        : await client.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) {
        setError(result.error.message || "Could not sign in. Please try again.");
      } else if (!result.data.session || !result.data.user) {
        setError("Your account could not be signed in yet. Please contact the site administrator.");
      } else {
        setPassword("");
        onSignedIn(result.data.user);
      }
    } catch {
      setError("Could not connect. Please check your connection and try again.");
    } finally { setBusy(false); }
  };

  return <section className={styles.card} aria-labelledby="teacher-auth-title">
    <div className={styles.eyebrow}>Wordcraft · Teacher account</div>
    <h1 id="teacher-auth-title" className={styles.title}>{signup ? "Create your account" : "Welcome back"}</h1>
    <p className={styles.intro}>{signup ? "Save your word sets and illustrations for your next lesson." : "Sign in to open your saved word sets."}</p>
    <form className={styles.form} onSubmit={submit}>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <label className={styles.label}>Email<input className={styles.input} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required maxLength={254} /></label>
      <label className={styles.label}>Password<input className={styles.input} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={signup ? "new-password" : "current-password"} required minLength={8} maxLength={128} />{signup && <span className={styles.help}>At least 8 characters.</span>}</label>
      {signup && <label className={styles.label}>Grade or grades you teach<input className={styles.input} type="text" value={grade} onChange={(event) => setGrade(event.target.value)} placeholder="For example, Grade 3–4" required maxLength={80} /><span className={styles.help}>You can enter your own grade level.</span></label>}
      <button className={styles.button} type="submit" disabled={busy}>{busy ? "Please wait…" : signup ? "Create account" : "Sign in"}</button>
    </form>
    <p className={styles.footer}>{signup ? "Already have an account? " : "New to Wordcraft? "}<button className={styles.switch} type="button" disabled={busy} onClick={() => { setSignup(!signup); setError(""); setPassword(""); }}>{signup ? "Sign in" : "Create an account"}</button></p>
  </section>;
}

export function TeacherAccount({ user, onSignOut, saving = false, beforeSignOut }: { user: User; onSignOut: () => void; saving?: boolean; beforeSignOut?: () => boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const grade = typeof user.user_metadata?.teaching_grade === "string" ? user.user_metadata.teaching_grade : "";
  const signOut = async () => {
    if (saving || (beforeSignOut && !beforeSignOut())) return;
    const client = createSupabaseBrowserClient();
    if (!client) { setError("Could not sign out. Please try again."); return; }
    setBusy(true);
    try {
      const { error: resultError } = await client.auth.signOut();
      if (resultError) setError("Could not sign out. Please try again.");
      else onSignOut();
    } catch { setError("Could not sign out. Please try again."); }
    finally { setBusy(false); }
  };
  return <div className={styles.account}>
    <div className={styles.accountInfo}><strong>{user.email}</strong>{grade && <small>Teaching: {grade}</small>}{error && <small role="alert">{error}</small>}</div>
    <button type="button" className={styles.switch} disabled={busy || saving} onClick={signOut}>{busy ? "Signing out…" : "Sign out"}</button>
  </div>;
}
