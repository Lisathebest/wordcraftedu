"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import styles from "./feedback-panel.module.css";

type FeedbackStatus = "idle" | "sending" | "success" | "error";

export function FeedbackPanel({ language }: { language: "en" | "zh" }) {
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [status, setStatus] = useState<FeedbackStatus>("idle");
  const [rateLimited, setRateLimited] = useState(false);
  const submissionId = useRef<string | null>(null);
  const inFlight = useRef(false);
  const requestController = useRef<AbortController | null>(null);
  const fieldId = useId();
  const isChinese = language === "zh";
  const sending = status === "sending";

  useEffect(() => () => requestController.current?.abort(), []);

  function editDraft(update: () => void) {
    update();
    submissionId.current = null;
    setStatus("idle");
    setRateLimited(false);
  }

  async function submitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !message.trim()) return;
    inFlight.current = true;
    setStatus("sending");
    setRateLimited(false);
    const controller = new AbortController();
    requestController.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      // Reuse this ID after a timeout: the first request may already be saved.
      submissionId.current ??= crypto.randomUUID();
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: submissionId.current,
          message: message.trim(),
          contact: contact.trim(),
          language,
          pagePath: isChinese ? "/zh" : "/",
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        setRateLimited(response.status === 429);
        throw new Error("Feedback was not confirmed.");
      }
      const result = await response.json() as { ok?: boolean };
      if (result.ok !== true) throw new Error("Feedback was not confirmed.");
      setMessage("");
      setContact("");
      submissionId.current = null;
      setStatus("success");
    } catch {
      setStatus("error");
    } finally {
      clearTimeout(timeout);
      requestController.current = null;
      inFlight.current = false;
    }
  }

  return <details className={styles.panel}>
    <summary className={styles.summary}>
      <span className={styles.mark} aria-hidden="true">✎</span>
      <span className={styles.heading}>
        <span>{isChinese ? "帮我们扩充词库" : "VOCABULARY IDEAS"}</span>
        <strong>{isChinese ? "想学什么词？" : "Give us your feedback~"}</strong>
        <small>{isChinese ? "告诉我们你想要的词书、主题词表或单词 list" : "What word lists, themes, or vocabulary would you like to practice?"}</small>
      </span>
      <span className={styles.toggle} aria-hidden="true" />
    </summary>
    <div className={styles.content}>
      <form className={styles.form} onSubmit={submitFeedback} aria-busy={sending}>
        <label className={styles.label} htmlFor={`${fieldId}-message`}>{isChinese ? "你的建议" : "Your feedback"}</label>
        <textarea
          id={`${fieldId}-message`}
          className={styles.message}
          value={message}
          onChange={(event) => editDraft(() => setMessage(event.target.value))}
          placeholder={isChinese ? "想练习的主题、需要的词表，或使用中遇到的问题……" : "A topic to practice, a word list you need, or something we can improve…"}
          maxLength={3000}
          required
          disabled={sending}
          aria-describedby={`${fieldId}-privacy`}
        />
        <label className={styles.label} htmlFor={`${fieldId}-contact`}>{isChinese ? "联系方式（选填）" : "Contact (optional)"}</label>
        <input
          id={`${fieldId}-contact`}
          className={styles.contact}
          type="text"
          value={contact}
          onChange={(event) => editDraft(() => setContact(event.target.value))}
          placeholder={isChinese ? "需要回复时，可留下邮箱" : "Your email, if you'd like a reply"}
          maxLength={254}
          disabled={sending}
        />
        <div className={styles.actions}>
          <p id={`${fieldId}-privacy`} className={styles.note}>{isChinese ? "只有网站管理员可以查看。" : "Only the site owner can read your feedback."}</p>
          <button className={styles.submit} type="submit" disabled={sending || !message.trim()}>{sending ? isChinese ? "提交中…" : "Sending…" : isChinese ? "提交建议" : "Send feedback"}</button>
        </div>
        {status === "success" && <p className={styles.success} role="status">{isChinese ? "已收到，谢谢你的建议！" : "Feedback received. Thank you!"}</p>}
        {status === "error" && <p className={styles.error} role="alert">{rateLimited ? isChinese ? "今天提交的建议已达到上限，请明天再试。内容已保留。" : "The feedback limit has been reached. Please try again tomorrow. Your message is still here." : isChinese ? "暂时无法确认是否提交成功。内容已保留，请重试。" : "We couldn't confirm your feedback was saved. Your message is still here; please try again."}</p>}
      </form>
    </div>
  </details>;
}
