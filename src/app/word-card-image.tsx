"use client";

import { useEffect, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import styles from "./word-card-image.module.css";

type PreviewPosition = { top: number; left: number; size: number };

export function WordCardImage({ src }: { src: string }) {
  const [preview, setPreview] = useState<PreviewPosition | null>(null);

  useEffect(() => {
    if (!preview) return;
    const hidePreview = () => setPreview(null);
    window.addEventListener("scroll", hidePreview, true);
    window.addEventListener("resize", hidePreview);
    return () => {
      window.removeEventListener("scroll", hidePreview, true);
      window.removeEventListener("resize", hidePreview);
    };
  }, [preview]);

  const showPreview = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === "touch") return;
    const image = event.currentTarget.getBoundingClientRect();
    const size = Math.min(260, window.innerWidth - 24, window.innerHeight - 24);
    setPreview({
      size,
      top: Math.max(12, image.top - size - 12),
      left: Math.min(Math.max(12, image.left + image.width / 2 - size / 2), window.innerWidth - size - 12),
    });
  };

  return <>
    <span className={styles.thumbnail} onPointerEnter={showPreview} onPointerLeave={() => setPreview(null)} onPointerCancel={() => setPreview(null)}>
      <img className={styles.thumbnailImage} src={src} alt="" />
    </span>
    {preview && createPortal(
      <span className={styles.preview} style={{ top: preview.top, left: preview.left, width: preview.size, height: preview.size }} aria-hidden="true">
        <img className={styles.previewImage} src={src} alt="" />
      </span>,
      document.body,
    )}
  </>;
}
