"use client";

import { useEffect, useState } from "react";
import { BingoBoard } from "@/app/bingo-board";
import { getBingoAnimationDuration, prefersReducedMotion } from "@/lib/bingo-animation";
import type { MatchState } from "@/types/game";

type BoardView = {
  eventKey: string;
  match: MatchState;
  celebration: { playerId: string; duration: number } | null;
};

/** Keep a learner's reward visible while the table moves on to the next turn. */
export function MatchBingoBoard({
  match,
  words,
  selectedWordIds,
  checking,
  playerSelectionRevision,
}: {
  match: MatchState;
  words: { id: string; word: string; image?: string }[];
  selectedWordIds: string[];
  checking: boolean;
  playerSelectionRevision: number;
}) {
  const latestSubmission = match.submissions[0];
  const eventKey = JSON.stringify([match.id, latestSubmission?.id, match.activeSeat, playerSelectionRevision]);
  const [view, setView] = useState<BoardView>(() => ({ eventKey, match, celebration: null }));

  // A new submission and its automatic turn change arrive in the same render.
  // Derive the displayed learner before rendering children so the reward never
  // flashes on the next learner's board. Timer ticks leave this state untouched.
  if (view.eventKey !== eventKey) {
    let celebration: BoardView["celebration"] = null;
    const previousSubmission = view.match.submissions[0];
    if (match.mode === "local" && match.id === view.match.id && latestSubmission?.valid && latestSubmission.id !== previousSubmission?.id) {
      const before = view.match.players.find((player) => player.id === latestSubmission.playerId);
      const after = match.players.find((player) => player.id === latestSubmission.playerId);
      const duration = before && after ? getBingoAnimationDuration(before.bingo, after.bingo, prefersReducedMotion()) : 0;
      if (duration > 0) celebration = { playerId: latestSubmission.playerId, duration };
    }
    setView({ eventKey, match, celebration });
  }

  useEffect(() => {
    if (!view.celebration) return;
    const timer = window.setTimeout(() => {
      setView((current) => current === view ? { ...current, celebration: null } : current);
    }, view.celebration.duration);
    return () => window.clearTimeout(timer);
  }, [view]);

  const activePlayerId = match.players[match.activeSeat]?.id;
  const displayedPlayerId = view.celebration?.playerId ?? activePlayerId;

  return <>
    {match.players.map((player) => <div key={`${match.id}-${player.id}`} hidden={player.id !== displayedPlayerId}>
      {player.id === displayedPlayerId && player.id !== activePlayerId && <p className="subtle" role="status">{player.name}&apos;s Bingo · Nice work!</p>}
      <BingoBoard
        key={`${match.id}-${player.id}`}
        progress={player.bingo}
        words={words}
        selectedWordIds={player.id === activePlayerId ? selectedWordIds : []}
        checking={player.id === activePlayerId && checking}
      />
    </div>)}
  </>;
}
