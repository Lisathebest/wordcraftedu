import { bingoLines } from "@/lib/bingo";
import type { BingoProgress } from "@/types/game";

export type BingoTransition = {
  board: BingoProgress;
  newlyLit: number[];
  lines: number[][];
  gainedLines: number;
  cleared: boolean;
  duration: number;
};

/** Compare game values, so timer ticks, restored games and failed attempts stay quiet. */
export function getBingoTransition(previous: BingoProgress, next: BingoProgress): BingoTransition | null {
  if (!previous.cards.length || next.bingos < previous.bingos || next.boardsCompleted < previous.boardsCompleted) return null;
  const cleared = next.boardsCompleted === previous.boardsCompleted + 1;
  const sameBoard = previous.size === next.size && previous.cards.length === next.cards.length
    && previous.cards.every((card, index) => card.wordId === next.cards[index]?.wordId);
  if (!cleared && (!sameBoard || next.boardsCompleted !== previous.boardsCompleted
    || previous.cards.some((card, index) => card.lit && !next.cards[index]?.lit))) return null;

  // The engine already dealt the next board. Reconstruct the completed one for its curtain call.
  const board = cleared
    ? { ...previous, cards: previous.cards.map((card) => ({ ...card, lit: true })), bingos: next.bingos }
    : next;
  const newlyLit = board.cards.flatMap((card, index) => card.lit && !previous.cards[index]?.lit ? [index] : []);
  if (!newlyLit.length) return null;
  const lines = bingoLines(board.size).filter((line) => line.every((index) => board.cards[index]?.lit)
    && !line.every((index) => previous.cards[index]?.lit));
  const gainedLines = Math.max(0, next.bingos - previous.bingos);
  return { board, newlyLit, lines, gainedLines, cleared, duration: cleared ? 3200 : gainedLines ? 2600 : 1200 };
}

export function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function getBingoAnimationDuration(previous: BingoProgress, next: BingoProgress, reducedMotion = false) {
  const transition = getBingoTransition(previous, next);
  return transition ? reducedMotion ? 1 : transition.duration : 0;
}
