"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { getBingoTransition, prefersReducedMotion, type BingoTransition } from "@/lib/bingo-animation";
import type { BingoProgress } from "@/types/game";
import styles from "./bingo-board.module.css";

type BingoWord = { id: string; word: string; image?: string };
type Celebration = BingoTransition & { id: number; words: BingoWord[] };
const NO_SELECTION: string[] = [];
const CONFETTI = Array.from({ length: 20 }, (_, index) => ({
  x: `${(index % 2 ? 1 : -1) * (38 + (index * 37) % 110)}px`,
  y: `${-75 - (index * 23) % 125}px`,
  turn: `${(index % 2 ? 1 : -1) * (130 + index * 31)}deg`,
  delay: `${520 + (index % 5) * 45}ms`,
}));

function RewardIcon({ trophy = false }: { trophy?: boolean }) {
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    {trophy ? <>
      <path d="M15 10H8v7c0 6 5 9 10 9M33 10h7v7c0 6-5 9-10 9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M14 7h20v12c0 8-5 13-10 13S14 27 14 19V7Z" fill="currentColor" />
      <path d="M24 31v8m-9 2h18" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      <path d="m24 12 2 4 4 .6-3 3 .7 4.4-3.7-2-3.7 2 .7-4.4-3-3 4-.6 2-4Z" fill="#fff5ca" />
    </> : <path d="m24 5 5.8 11.7 12.9 1.9-9.3 9.1 2.2 12.8L24 34.4l-11.6 6.1 2.2-12.8-9.3-9.1 12.9-1.9L24 5Z" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />}
  </svg>;
}

export function BingoBoard({
  progress,
  words,
  language = "en",
  selectedWordIds = NO_SELECTION,
  checking = false,
}: {
  progress: BingoProgress;
  words: BingoWord[];
  language?: "en" | "zh";
  selectedWordIds?: string[];
  checking?: boolean;
}) {
  const signature = JSON.stringify(progress);
  const [view, setView] = useState(() => ({ signature, progress, words, event: null as Celebration | null, sequence: 0 }));
  // Adjust before painting: a cleared board must not flash the freshly dealt cards first.
  if (view.signature !== signature) {
    const transition = getBingoTransition(view.progress, progress);
    const sequence = view.sequence + 1;
    setView({ signature, progress, words, sequence,
      event: transition ? { ...transition, duration: prefersReducedMotion() ? 1 : transition.duration, id: sequence, words: [...view.words, ...words] } : null });
  }
  const event = view.event;
  useEffect(() => {
    if (!event) return;
    const timer = window.setTimeout(() => {
      setView((current) => current.event?.id === event.id ? { ...current, event: null } : current);
    }, event.duration);
    return () => window.clearTimeout(timer);
  }, [event]);

  const zh = language === "zh";
  const labels = zh
    ? { title: "单词 Bingo", description: "把词格里的单词用进正确的句子，点亮它们。横行、竖列、对角线都能连成 Bingo。", lines: "Bingo 数", boards: "完成卡片", lit: "已点亮", next: "用句子点亮词格，集满一张就能开启下一张。", empty: "当前词库没有可用词汇，添加词汇后就能开始 Bingo。" }
    : { title: "Vocabulary Bingo", description: "Use these words in correct sentences to light them up. Complete a row, column, or diagonal to make a Bingo.", lines: "Bingo lines", boards: "Boards cleared", lit: "lit", next: "One good sentence at a time. Light every square for a fresh board.", empty: "This word set has no available words. Add vocabulary to start a Bingo board." };
  const board = event?.cleared ? event.board : progress;
  const wordById = new Map([...(event?.words ?? []), ...words].map((word) => [word.id, word]));
  const totalSquares = board.cards.length;
  const litSquares = board.cards.filter((card) => card.lit).length;
  const selectedCount = board.cards.filter((card) => !card.lit && selectedWordIds.includes(card.wordId)).length;
  const reward = Boolean(event && (event.gainedLines || event.cleared));
  const rewardTitle = event?.cleared ? (zh ? "整张点亮！" : "All lit up!") : "BINGO!";
  const rewardDetail = event?.cleared
    ? (zh ? "漂亮！准备开启下一张" : "Beautiful work. A fresh board awaits.")
    : zh ? `新连成 ${event?.gainedLines ?? 0} 条 Bingo` : `+${event?.gainedLines ?? 0} Bingo ${(event?.gainedLines ?? 0) === 1 ? "line" : "lines"}`;
  const status = event
    ? reward ? `${rewardTitle} ${rewardDetail}` : zh ? `点亮了 ${event.newlyLit.length} 个词格！` : `${event.newlyLit.length} ${event.newlyLit.length === 1 ? "word lit" : "words lit"}. Nice sentence!`
    : checking && selectedCount ? (zh ? "正在检查句子，词格准备就绪…" : "Checking your sentence. Squares at the ready…")
    : selectedCount ? (zh ? `${selectedCount} 个词格准备点亮` : `${selectedCount} ${selectedCount === 1 ? "square" : "squares"} ready to light`)
    : zh ? "选好词，写一句，让它亮起来" : "Pick a word. Make a sentence. Watch it glow.";
  const boardKey = `${board.boardsCompleted}:${board.cards.map((card) => card.wordId).join(",")}`;

  return <section className={`${styles.panel} ${zh ? styles.zh : ""}`} aria-label={labels.title}>
    <header className={styles.header}>
      <div className={styles.headingCopy}>
        <div className={styles.kicker}><span className={styles.stamp} aria-hidden="true">✦</span><span>{labels.title}</span><span className={styles.boardSize}>{board.size ? `${board.size} × ${board.size}` : "—"}</span></div>
        <h3>{zh ? "用句子点亮词格" : "Your sentence lights it up!"}</h3>
        <p>{labels.description}</p>
      </div>
      <div className={styles.totals} aria-label={zh ? "本轮 Bingo 统计" : "Round Bingo totals"}>
        <div className={styles.lineTotal}><span className={styles.totalIcon}><RewardIcon /></span><strong key={`lines-${progress.bingos}`} className={event?.gainedLines ? styles.totalBump : undefined}>{progress.bingos}</strong><span>{labels.lines}</span></div>
        <div className={styles.boardTotal}><span className={styles.totalIcon}><RewardIcon trophy /></span><strong key={`boards-${progress.boardsCompleted}`} className={event?.cleared ? styles.totalBump : undefined}>{progress.boardsCompleted}</strong><span>{labels.boards}</span></div>
      </div>
    </header>

    <div className={`${styles.status} ${event ? styles.statusSuccess : ""}`} role="status" aria-live="polite" aria-atomic="true">
      <span className={`${styles.statusMark} ${checking && selectedCount ? styles.statusChecking : ""}`} aria-hidden="true">{event ? "✦" : selectedCount ? "◉" : "✧"}</span>
      <span>{status}</span>
    </div>

    {totalSquares ? <div className={styles.boardStage} data-celebrating={event?.cleared || undefined}>
      <div key={boardKey} className={styles.grid} role="group" aria-label={zh ? `${board.size}乘${board.size}单词 Bingo 卡` : `${board.size} by ${board.size} vocabulary Bingo board`} style={{ "--size": board.size } as CSSProperties}>
        {board.cards.map((card, index) => {
          const word = wordById.get(card.wordId);
          const litOrder = event?.newlyLit.indexOf(index) ?? -1;
          const newlyLit = litOrder >= 0;
          const selected = !card.lit && selectedWordIds.includes(card.wordId);
          const winning = event?.lines.some((line) => line.includes(index));
          const cellLabel = `${word?.word || card.wordId}${card.lit ? (zh ? "，已点亮" : ", lit") : selected ? (zh ? "，准备点亮" : ", ready to light") : (zh ? "，未点亮" : ", not lit")}`;
          return <div className={styles.cellSlot} key={`${card.wordId}-${index}`} style={{ "--deal-delay": `${index * 38}ms` } as CSSProperties}>
            <div className={`${styles.cell} ${card.lit ? styles.cellLit : ""} ${selected ? styles.cellSelected : ""} ${selected && checking ? styles.cellChecking : ""} ${newlyLit ? styles.cellNew : ""} ${winning ? styles.cellWinning : ""}`}
              key={newlyLit ? `lit-${event?.id}` : "rest"} data-tone={index % 6} role="img" aria-label={cellLabel}
              style={{ "--light-delay": `${Math.max(0, litOrder) * 85}ms` } as CSSProperties}>
              <span className={styles.cellNumber} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
              {word?.image ? <img className={styles.wordIcon} src={word.image} alt="" aria-hidden="true" loading="lazy" /> : <span className={styles.iconPlaceholder} aria-hidden="true">✦</span>}
              <span className={styles.word}>{word?.word || card.wordId}</span>
              {card.lit && <span className={styles.check} aria-hidden="true"><svg viewBox="0 0 20 20" fill="none"><path d="m5 10 3.3 3.5L15 6.8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></span>}
              {newlyLit && <span className={styles.tileSparkles} aria-hidden="true"><i>✦</i><i>✧</i><i>✦</i></span>}
            </div>
          </div>;
        })}
      </div>
      {event && event.lines.length > 0 && <svg key={`lines-${event.id}`} className={styles.lineLayer} viewBox={`0 0 ${board.size * 100} ${board.size * 100}`} aria-hidden="true">
        {event.lines.map((line, index) => {
          const first = line[0];
          const last = line[line.length - 1];
          return <g key={line.join("-")} style={{ "--line-delay": `${380 + index * 90}ms` } as CSSProperties}>
            <line x1={(first % board.size) * 100 + 50} y1={Math.floor(first / board.size) * 100 + 50} x2={(last % board.size) * 100 + 50} y2={Math.floor(last / board.size) * 100 + 50} pathLength="1" className={styles.lineGlow} />
            <line x1={(first % board.size) * 100 + 50} y1={Math.floor(first / board.size) * 100 + 50} x2={(last % board.size) * 100 + 50} y2={Math.floor(last / board.size) * 100 + 50} pathLength="1" className={styles.lineTrace} />
          </g>;
        })}
      </svg>}
      {reward && <div key={`reward-${event?.id}`} className={`${styles.rewardLayer} ${event?.cleared ? styles.rewardFull : ""}`} aria-hidden="true">
        <div className={styles.confetti}>{CONFETTI.map((piece, index) => <i key={index} data-color={index % 5} style={{ "--x": piece.x, "--y": piece.y, "--turn": piece.turn, "--delay": piece.delay } as CSSProperties} />)}</div>
        <div className={styles.rewardCard}>
          <span className={styles.rewardEmblem}><RewardIcon trophy={event?.cleared} /></span>
          <span className={styles.rewardEyebrow}>{event?.cleared ? (zh ? "满格成就" : "BOARD COMPLETE") : (zh ? "连线成功" : "WORDS CONNECTED")}</span>
          <strong>{rewardTitle}</strong>
          <span className={styles.rewardDetail}>{rewardDetail}</span>
          {event?.cleared && <span className={styles.rewardDots}><i /><i /><i /></span>}
        </div>
      </div>}
    </div> : <div className={styles.empty}>{labels.empty}</div>}

    <footer className={styles.footer}>
      <div className={styles.progressHeading}><span><strong>{litSquares}</strong><span> / {totalSquares} {labels.lit}</span></span><span>{zh ? `第 ${board.boardsCompleted + 1} 张` : `Board ${board.boardsCompleted + 1}`}</span></div>
      <div className={styles.progressTrack} role="progressbar" aria-label={labels.lit} aria-valuemin={0} aria-valuemax={totalSquares || 1} aria-valuenow={litSquares}>
        <span style={{ transform: `scaleX(${totalSquares ? litSquares / totalSquares : 0})` }} />
      </div>
      <p>{totalSquares ? labels.next : labels.empty}</p>
    </footer>
  </section>;
}
