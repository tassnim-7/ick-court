import { useEffect, useState } from 'react';
import { ArrowRight, Eye, Gavel, Lock, Plus, RotateCcw, Users } from 'lucide-react';
import { getVerdictLabel } from '../lib/cases';
import {
  ALLOWED_REACTIONS,
  type ParticipantRole,
  type ReactionEmoji,
  type RoomSnapshot,
} from '../types';

interface CourtStageProps {
  room: RoomSnapshot;
  clientId: string;
  role: ParticipantRole;
  isHost: boolean;
  onLockVote: (value: number) => void;
  onReveal: () => void;
  onNextCase: () => void;
  onSubmitCustomCase: (text: string) => void;
  onRestartTimer: () => void;
  onReact: (emoji: ReactionEmoji) => void;
  onSwitchRole: (nextRole: ParticipantRole) => void;
  onTickLastSeconds?: () => void;
}

export function CourtStage({
  room,
  clientId,
  role,
  isHost,
  onLockVote,
  onReveal,
  onNextCase,
  onSubmitCustomCase,
  onRestartTimer,
  onReact,
  onSwitchRole,
  onTickLastSeconds,
}: CourtStageProps) {
  const [sliderValue, setSliderValue] = useState(5);
  const [showCustom, setShowCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState('');
  const [remainingMs, setRemainingMs] = useState<number>(0);

  const me = room.participants.find((p) => p.id === clientId);
  const players = room.participants.filter((p) => p.role === 'player');
  const spectators = room.participants.filter((p) => p.role === 'spectator' && p.connected);
  const myVoteLocked = Boolean(me?.hasVoted);

  // Reset slider cleanly when a new round starts
  useEffect(() => {
    setSliderValue(5);
  }, [room.round]);

  // Live synchronized countdown for the 20s outlier defense trial
  useEffect(() => {
    if (!room.revealed || !room.defenseEndsAt) {
      setRemainingMs(0);
      return;
    }

    let lastWholeSec = -1;
    const update = () => {
      const left = Math.max(0, (room.defenseEndsAt ?? 0) - Date.now());
      setRemainingMs(left);
      const wholeSec = Math.ceil(left / 1000);
      if (wholeSec > 0 && wholeSec <= 3 && wholeSec !== lastWholeSec) {
        lastWholeSec = wholeSec;
        onTickLastSeconds?.();
      }
    };
    update();
    const id = window.setInterval(update, 120);
    return () => window.clearInterval(id);
  }, [room.revealed, room.defenseEndsAt, onTickLastSeconds]);

  const verdict = room.revealed && room.average !== null ? getVerdictLabel(room.average) : null;
  const remainingSec = Math.ceil(remainingMs / 1000);
  const timerPct = room.defenseEndsAt ? Math.min(100, (remainingMs / 20_000) * 100) : 0;

  // Build 0..10 distribution histogram when revealed
  const buckets = Array.from({ length: 11 }, (_, score) => ({
    score,
    voters: players.filter((p) => p.hasVoted && p.vote === score),
  }));
  const maxBucket = Math.max(1, ...buckets.map((b) => b.voters.length));

  const submitCustom = () => {
    const clean = customDraft.trim();
    if (!clean) return;
    onSubmitCustomCase(clean);
    setCustomDraft('');
    setShowCustom(false);
  };

  return (
    <div className="space-y-5">
      {/* Live Case Card */}
      <section className="sticker-card p-6 sm:p-7 text-center animate-pop-in">
        <div className="flex items-center justify-center gap-2 text-xs font-extrabold tracking-wide text-[#14102b]/60">
          <span className="tabular-nums">Case #{room.round + 1}</span>
          {room.isCustomCase && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#c8ff3d] bg-[#14102b] px-2 py-0.5 rounded-full">custom</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {room.votedCount}/{room.connectedPlayerCount || players.length} locked in
          </span>
        </div>

        <h2 className="mt-3 text-2xl sm:text-[2.1rem] font-extrabold leading-[1.18] text-[#14102b] text-balance">
          They’re a 10 but they {room.caseText}
        </h2>
      </section>

      {/* Voting / Waiting / Spectator Stage */}
      {!room.revealed && role === 'player' && !myVoteLocked && (
        <section className="sticker-card p-6 text-center space-y-4">
          <div className="flex items-center justify-between text-xs font-extrabold text-[#14102b]/60">
            <span>0 · major ick</span>
            <span>5 · mid</span>
            <span>10 · still a 10</span>
          </div>

          <div className="text-6xl sm:text-7xl font-extrabold text-[#14102b] tabular-nums leading-none">
            {sliderValue}
          </div>

          <div className="px-1 pt-1">
            <input
              type="range"
              min={0}
              max={10}
              step={1}
              value={sliderValue}
              onChange={(e) => setSliderValue(Number(e.target.value))}
              aria-label="Your rating from 0 to 10"
              className="ick-slider"
            />
            <div className="mt-2 flex justify-between px-1 text-[11px] font-bold text-[#14102b]/45 tabular-nums">
              {Array.from({ length: 11 }, (_, n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSliderValue(n)}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-colors ${
                    sliderValue === n ? 'bg-[#14102b] text-[#c8ff3d]' : 'hover:bg-[#14102b]/10'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onLockVote(sliderValue)}
              className="sticker-btn min-h-[48px] px-8 py-3 bg-[#c8ff3d] text-[#14102b] font-extrabold text-lg inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Lock className="w-5 h-5" />
              Lock it in
            </button>
          </div>
        </section>
      )}

      {!room.revealed && role === 'player' && myVoteLocked && (
        <section className="sticker-card-sm p-5 bg-[#c8ff3d] text-center flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-left">
            <p className="text-sm font-extrabold text-[#14102b]">
              Your vote is locked at <span className="tabular-nums text-lg">{me?.vote}</span> / 10
            </p>
            <p className="text-xs font-bold text-[#14102b]/70">
              Waiting for the rest of the jury — reveals automatically when everyone locks in.
            </p>
          </div>
          <span className="text-sm font-extrabold text-[#14102b] tabular-nums shrink-0">
            {room.votedCount}/{room.connectedPlayerCount || players.length} ready
          </span>
        </section>
      )}

      {role === 'spectator' && (
        <section className="sticker-card-sm p-4 bg-[#6ce5ff] flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-left">
            <Eye className="w-5 h-5 text-[#14102b] shrink-0" />
            <div>
              <p className="text-sm font-extrabold text-[#14102b]">
                Live viewer mode
              </p>
              <p className="text-xs font-bold text-[#14102b]/75">
                {room.revealed
                  ? 'Verdict is live on screen.'
                  : `Watching the jury vote · ${room.votedCount} of ${room.connectedPlayerCount || players.length} locked in.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSwitchRole('player')}
            className="sticker-btn min-h-[40px] px-4 py-1.5 bg-white text-[#14102b] font-extrabold text-xs whitespace-nowrap"
          >
            Join voting
          </button>
        </section>
      )}

      {/* Revealed Verdict + Outlier Defense Timer + Distribution */}
      {room.revealed && verdict && room.average !== null && (
        <section className="sticker-card p-6 space-y-5 animate-pop-in bg-[#14102b] text-white">
          <div className="text-center space-y-1.5">
            <p className="text-xs font-bold tracking-wide text-[#c8ff3d]">
              The jury says
            </p>
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <span className="text-5xl sm:text-6xl font-extrabold text-[#c8ff3d] tabular-nums leading-none">
                {room.average.toFixed(1)}
              </span>
              <span className="text-xl sm:text-2xl font-extrabold text-white">
                {verdict.label} {verdict.emoji}
              </span>
            </div>
          </div>

          {room.outlierName && (
            <div className="rounded-2xl border-2 border-[#ff5fc8] bg-[#ff5fc8]/15 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 text-sm sm:text-base font-extrabold text-white">
                  <Gavel className="w-4 h-4 text-[#ff5fc8] shrink-0" />
                  <span>
                    {room.outlierName} is on trial — defend yourself
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold text-[#c8ff3d] tabular-nums">
                    {remainingSec > 0 ? `${remainingSec}s left` : 'Time’s up'}
                  </span>
                  <button
                    type="button"
                    onClick={onRestartTimer}
                    className="px-2.5 py-1 rounded-full bg-white text-[#14102b] text-xs font-extrabold inline-flex items-center gap-1 hover:bg-[#c8ff3d] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    20s
                  </button>
                </div>
              </div>
              <div className="h-3 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full bg-[#ff5fc8] transition-[width] duration-150 ease-linear"
                  style={{ width: `${timerPct}%` }}
                />
              </div>
            </div>
          )}

          {/* 0-10 Live Score Distribution */}
          <div className="pt-1">
            <div className="grid grid-cols-11 gap-1 items-end h-20">
              {buckets.map((b) => {
                const heightPct = b.voters.length > 0 ? Math.max(22, (b.voters.length / maxBucket) * 100) : 6;
                const isAvgCol = Math.round(room.average!) === b.score;
                return (
                  <div key={b.score} className="flex flex-col items-center justify-end h-full gap-1">
                    {b.voters.length > 0 && (
                      <span className="text-[10px] font-extrabold text-[#c8ff3d] tabular-nums leading-none">
                        {b.voters.length}
                      </span>
                    )}
                    <div
                      title={
                        b.voters.length
                          ? `${b.score}: ${b.voters.map((v) => v.name).join(', ')}`
                          : `${b.score}: no votes`
                      }
                      className={`w-full rounded-t-md transition-all duration-300 ${
                        b.voters.length > 0
                          ? isAvgCol
                            ? 'bg-[#c8ff3d]'
                            : 'bg-[#ff5fc8]'
                          : 'bg-white/12'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-11 gap-1 mt-1 text-center text-[11px] font-bold text-white/60 tabular-nums">
              {buckets.map((b) => (
                <span key={b.score}>{b.score}</span>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Jury Stickers */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2 text-xs font-extrabold text-white/90">
            <Users className="w-4 h-4 shrink-0" />
            <span>The jury · {players.length}</span>
            {spectators.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#c8ff3d] tabular-nums">
                  {spectators.length} watching live ({spectators.map((s) => s.name).join(', ')})
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap justify-center sm:justify-start gap-2.5">
          {players.map((p, idx) => {
            const isOutlier = room.revealed && room.outlierId === p.id;
            const tiltClass = idx % 2 === 0 ? '-rotate-1' : 'rotate-1';
            const bgClass = isOutlier
              ? 'bg-[#ffe047]'
              : idx % 2 === 1
                ? 'bg-[#ff5fc8]'
                : 'bg-white';

            return (
              <div
                key={p.id}
                className={`sticker-card-sm px-3.5 py-2.5 flex items-center gap-2 font-extrabold text-[#14102b] ${tiltClass} ${bgClass} ${
                  p.connected ? '' : 'opacity-55'
                }`}
              >
                <span className="text-sm whitespace-nowrap">
                  {p.isHost ? '👑 ' : ''}
                  {p.name}
                  {p.id === clientId ? ' (you)' : ''}
                </span>
                <span className="text-sm font-extrabold tabular-nums">
                  {room.revealed
                    ? p.hasVoted
                      ? p.vote
                      : '🙈'
                    : p.hasVoted
                      ? '✅'
                      : '🤔'}
                </span>
                {p.reaction && (
                  <span className="text-base leading-none" aria-label={`reacted ${p.reaction}`}>
                    {p.reaction}
                  </span>
                )}
                {!p.connected && (
                  <span className="text-[10px] font-bold text-[#14102b]/65">away</span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Reactions + Round Actions */}
      <section className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-1.5 flex-wrap justify-center">
          {ALLOWED_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onReact(emoji)}
              aria-label={`Send reaction ${emoji}`}
              className={`sticker-btn min-w-[44px] min-h-[44px] text-lg inline-flex items-center justify-center ${
                me?.reaction === emoji ? 'bg-[#ff5fc8]' : 'bg-white'
              }`}
            >
              {emoji}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-center">
          {(role === 'player' || isHost) && (
            <>
              {!room.revealed && (
                <button
                  type="button"
                  onClick={onReveal}
                  className="sticker-btn min-h-[44px] px-4 py-2 bg-[#ffe047] text-[#14102b] font-extrabold text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  Reveal now
                </button>
              )}

              <button
                type="button"
                onClick={onNextCase}
                className="sticker-btn min-h-[44px] px-5 py-2 bg-[#c8ff3d] text-[#14102b] font-extrabold text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                Next case
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setShowCustom((v) => !v)}
                className="sticker-btn min-h-[44px] px-3.5 py-2 bg-white text-[#14102b] font-extrabold text-sm inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Custom
              </button>
            </>
          )}

          {role === 'player' && (
            <button
              type="button"
              onClick={() => onSwitchRole('spectator')}
              className="text-xs font-bold text-white/80 hover:text-white underline underline-offset-4 px-2 py-2 cursor-pointer whitespace-nowrap"
            >
              Watch only
            </button>
          )}
        </div>
      </section>

      {showCustom && (
        <section className="sticker-card-sm p-4 space-y-2.5 animate-pop-in">
          <label htmlFor="custom-case-input" className="block text-xs font-extrabold text-[#14102b]">
            Toss in your own case: “They’re a 10 but they…”
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="custom-case-input"
              type="text"
              maxLength={180}
              value={customDraft}
              onChange={(e) => setCustomDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) submitCustom();
              }}
              placeholder="clap at the end of a Netflix movie"
              className="sticker-input flex-1 min-w-0 px-4 py-2.5 text-sm font-bold placeholder:font-medium placeholder:text-[#14102b]/45"
            />
            <button
              type="button"
              onClick={submitCustom}
              disabled={!customDraft.trim()}
              className="sticker-btn min-h-[44px] px-5 py-2 bg-[#c8ff3d] text-[#14102b] font-extrabold text-sm whitespace-nowrap"
            >
              Start case
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
