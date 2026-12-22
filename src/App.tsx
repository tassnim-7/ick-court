import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  Eye,
  LogOut,
  MessageSquare,
  Scale,
  Share2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { CourtStage } from './components/CourtStage';
import { GroupChat } from './components/GroupChat';
import { ShareCard } from './components/ShareCard';
import { formatCode, normalizeCode } from './lib/cases';
import {
  getOrCreateClientId,
  getWebSocketUrl,
  loadSavedName,
  readUrlJoinParams,
  saveName,
  syncUrlRoom,
} from './lib/socket';
import { playLockSound, playRevealSound, playTickSound } from './lib/sound';
import type {
  ClientToServerMessage,
  ParticipantRole,
  ReactionBurst,
  ReactionEmoji,
  RoomPreview,
  RoomSnapshot,
  ServerToClientMessage,
} from './types';

type Screen = 'home' | 'setup' | 'lobby' | 'game';
type SetupMode = 'host' | 'join' | 'watch';

interface FloatingBurst extends ReactionBurst {
  leftPct: number;
}

export default function App() {
  const clientIdRef = useRef<string>(getOrCreateClientId());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef<boolean>(false);
  const activeSessionRef = useRef<{
    code: string;
    name: string;
    role: ParticipantRole;
    createIfMissing: boolean;
  } | null>(null);
  const lastRevealedKeyRef = useRef<string>('');
  const codeInputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const lastSeenMsgCountRef = useRef<number>(0);

  const [screen, setScreen] = useState<Screen>('home');
  const [setupMode, setSetupMode] = useState<SetupMode>('join');
  const [nameInput, setNameInput] = useState<string>(() => loadSavedName());
  const [codeDigits, setCodeDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [roomPreview, setRoomPreview] = useState<RoomPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const roomRef = useRef<RoomSnapshot | null>(null);
  const [myRole, setMyRole] = useState<ParticipantRole>('player');
  const [isHost, setIsHost] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [mobileTab, setMobileTab] = useState<'court' | 'chat'>('court');
  const [unreadChat, setUnreadChat] = useState(0);
  const [bursts, setBursts] = useState<FloatingBurst[]>([]);

  const enteredCode = codeDigits.join('');

  const sendWs = useCallback((msg: ClientToServerMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }, []);

  const clearTimers = () => {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  };

  const fetchPreview = useCallback(async (code: string) => {
    if (!/^\d{6}$/.test(code)) {
      setRoomPreview(null);
      return;
    }
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/rooms/${code}/exists`);
      if (!res.ok) {
        setRoomPreview(null);
        return;
      }
      const data = (await res.json()) as RoomPreview;
      setRoomPreview(data);
    } catch {
      setRoomPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  // Read initial share link (?room=123456&mode=watch or #123456)
  useEffect(() => {
    const { code, mode } = readUrlJoinParams();
    if (code) {
      setCodeDigits(code.split(''));
      setSetupMode(mode === 'spectator' ? 'watch' : 'join');
      setScreen('setup');
      fetchPreview(code);
    }
  }, [fetchPreview]);

  // Live preview whenever user types a 6-digit code in join/watch setup
  useEffect(() => {
    if (screen !== 'setup' || setupMode === 'host') return;
    if (enteredCode.length === 6) {
      fetchPreview(enteredCode);
    } else {
      setRoomPreview(null);
    }
  }, [screen, setupMode, enteredCode, fetchPreview]);

  // Track unread chat messages on mobile while on the Court tab
  useEffect(() => {
    if (!room) {
      lastSeenMsgCountRef.current = 0;
      setUnreadChat(0);
      return;
    }
    if (mobileTab === 'chat') {
      lastSeenMsgCountRef.current = room.messages.length;
      setUnreadChat(0);
    } else if (room.messages.length > lastSeenMsgCountRef.current) {
      setUnreadChat((prev) => prev + (room.messages.length - lastSeenMsgCountRef.current));
      lastSeenMsgCountRef.current = room.messages.length;
    } else {
      lastSeenMsgCountRef.current = room.messages.length;
    }
  }, [room?.messages.length, mobileTab, room]);

  // Play reveal sound when round transitions to revealed
  useEffect(() => {
    if (!room) return;
    const key = `${room.code}-${room.round}-${room.revealed ? 'open' : 'closed'}`;
    if (room.revealed && lastRevealedKeyRef.current !== key) {
      lastRevealedKeyRef.current = key;
      playRevealSound();
    } else if (!room.revealed) {
      lastRevealedKeyRef.current = key;
    }
  }, [room]);

  const disconnect = useCallback(() => {
    intentionalCloseRef.current = true;
    activeSessionRef.current = null;
    clearTimers();
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setConnected(false);
    setConnecting(false);
    roomRef.current = null;
    setRoom(null);
    setIsHost(false);
    setShowShareModal(false);
    setMobileTab('court');
    setUnreadChat(0);
    syncUrlRoom(null);
  }, []);

  const connectAndJoin = useCallback(
    (session: {
      code: string;
      name: string;
      role: ParticipantRole;
      createIfMissing: boolean;
    }) => {
      intentionalCloseRef.current = false;
      activeSessionRef.current = session;
      clearTimers();
      setConnecting(true);
      setErrorMsg('');

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        setConnected(true);
        setConnecting(false);
        ws.send(
          JSON.stringify({
            type: 'room:join',
            code: session.code,
            clientId: clientIdRef.current,
            name: session.name,
            role: session.role,
            createIfMissing: session.createIfMissing,
          } satisfies ClientToServerMessage)
        );
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' } satisfies ClientToServerMessage));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'room:state') {
          roomRef.current = msg.state;
          setRoom(msg.state);
          setMyRole(msg.you.role);
          setIsHost(msg.you.isHost);
          setErrorMsg('');
          setConnecting(false);
          // Once joined, subsequent reconnects shouldn't recreate a vanished room automatically
          if (activeSessionRef.current) {
            activeSessionRef.current = {
              ...activeSessionRef.current,
              role: msg.you.role,
              createIfMissing: false,
            };
          }
          syncUrlRoom(msg.state.code, msg.you.role);
          setScreen(msg.state.phase === 'playing' ? 'game' : 'lobby');
          return;
        }

        if (msg.type === 'reaction:burst') {
          const leftPct = 18 + Math.random() * 64;
          const burstItem: FloatingBurst = { ...msg.burst, leftPct };
          setBursts((prev) => [...prev.slice(-10), burstItem]);
          window.setTimeout(() => {
            setBursts((prev) => prev.filter((b) => b.id !== burstItem.id));
          }, 1700);
          return;
        }

        if (msg.type === 'room:error') {
          setErrorMsg(msg.error);
          setConnecting(false);
          if (msg.code === 'ROOM_NOT_FOUND' && !roomRef.current) {
            intentionalCloseRef.current = true;
            activeSessionRef.current = null;
            clearTimers();
            ws.close();
          }
        }
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        clearTimers();
        setConnected(false);
        if (!intentionalCloseRef.current && activeSessionRef.current) {
          setConnecting(true);
          const current = activeSessionRef.current;
          reconnectTimerRef.current = window.setTimeout(() => {
            connectAndJoin(current);
          }, 1500);
        } else {
          setConnecting(false);
        }
      };

      ws.onerror = () => {
        // onclose handles retry
      };
    },
    []
  );

  useEffect(() => {
    return () => {
      intentionalCloseRef.current = true;
      clearTimers();
      wsRef.current?.close();
    };
  }, []);

  const openSetup = (mode: SetupMode) => {
    setSetupMode(mode);
    setErrorMsg('');
    if (mode === 'host') {
      setRoomPreview(null);
    }
    setScreen('setup');
  };

  const handleDigitChange = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
      setCodeDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }
    setCodeDigits((prev) => {
      const next = [...prev];
      const slice = digits.slice(0, 6 - index).split('');
      slice.forEach((d, offset) => {
        next[index + offset] = d;
      });
      return next;
    });
    const focusIdx = Math.min(5, index + digits.length);
    codeInputsRef.current[focusIdx]?.focus();
  };

  const handleDigitKeyDown = (index: number, key: string) => {
    if (key === 'Backspace' && !codeDigits[index] && index > 0) {
      codeInputsRef.current[index - 1]?.focus();
    }
  };

  const handleSubmitSetup = () => {
    const trimmed = nameInput.trim();
    const role: ParticipantRole = setupMode === 'watch' ? 'spectator' : 'player';
    const finalName = trimmed || (role === 'spectator' ? 'Viewer' : '');
    if (!finalName) {
      setErrorMsg('Enter your name first so the jury knows who’s talking.');
      return;
    }

    let targetCode = enteredCode;
    if (setupMode === 'host') {
      targetCode = String(Math.floor(100000 + Math.random() * 900000));
    } else if (!/^\d{6}$/.test(targetCode)) {
      setErrorMsg('Enter the 6-digit room code.');
      return;
    }

    saveName(finalName);
    connectAndJoin({
      code: targetCode,
      name: finalName,
      role,
      createIfMissing: setupMode === 'host',
    });
  };

  const handleLeave = () => {
    disconnect();
    setScreen('home');
    setErrorMsg('');
  };

  const handleLockVote = (value: number) => {
    if (!room) return;
    playLockSound();
    sendWs({ type: 'vote:lock', code: room.code, clientId: clientIdRef.current, value });
  };

  const handleReveal = () => {
    if (!room) return;
    sendWs({ type: 'round:reveal', code: room.code, clientId: clientIdRef.current });
  };

  const handleNextCase = () => {
    if (!room) return;
    sendWs({ type: 'round:next', code: room.code, clientId: clientIdRef.current });
  };

  const handleCustomCase = (text: string) => {
    if (!room) return;
    sendWs({ type: 'round:custom-case', code: room.code, clientId: clientIdRef.current, text });
  };

  const handleRestartTimer = () => {
    if (!room) return;
    sendWs({ type: 'defense:restart', code: room.code, clientId: clientIdRef.current });
  };

  const handleReact = (emoji: ReactionEmoji) => {
    if (!room) return;
    sendWs({ type: 'reaction:send', code: room.code, clientId: clientIdRef.current, emoji });
  };

  const handleSwitchRole = (nextRole: ParticipantRole) => {
    if (!room) return;
    sendWs({ type: 'role:switch', code: room.code, clientId: clientIdRef.current, role: nextRole });
  };

  const handleSendText = (text: string) => {
    if (!room) return;
    sendWs({ type: 'chat:send', code: room.code, clientId: clientIdRef.current, text });
  };

  const handleSendAudio = (audio: string, durationSec: number) => {
    if (!room) return;
    sendWs({ type: 'chat:send', code: room.code, clientId: clientIdRef.current, audio, durationSec });
  };

  const handleDeleteMsg = (messageId: string) => {
    if (!room) return;
    sendWs({ type: 'chat:delete', code: room.code, clientId: clientIdRef.current, messageId });
  };

  const handleStartGame = () => {
    if (!room) return;
    sendWs({ type: 'room:start', code: room.code, clientId: clientIdRef.current });
  };

  const inRoom = (screen === 'lobby' || screen === 'game') && room !== null;

  return (
    <div className="min-h-screen flex flex-col relative overflow-x-clip">
      {/* Floating live reaction bursts */}
      <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
        {bursts.map((b) => (
          <div
            key={b.id}
            style={{ left: `${b.leftPct}%`, bottom: '18%' }}
            className="absolute animate-burst-float flex flex-col items-center"
          >
            <span className="text-4xl drop-shadow-[0_3px_0_#14102b]">{b.emoji}</span>
            <span className="text-[11px] font-extrabold text-white bg-[#14102b] px-2 py-0.5 rounded-full whitespace-nowrap">
              {b.senderName}
            </span>
          </div>
        ))}
      </div>

      {/* Compact single-row Top Bar */}
      <header className="w-full max-w-6xl mx-auto px-4 sm:px-6 pt-4 pb-2 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => (inRoom ? setShowShareModal(true) : setScreen('home'))}
          className="text-2xl sm:text-3xl font-extrabold text-[#c8ff3d] tracking-tight -rotate-2 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-2 drop-shadow-[3px_3px_0_#14102b]"
        >
          <Scale className="w-6 h-6 sm:w-7 sm:h-7" />
          Ick Court
        </button>

        {inRoom && room ? (
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden sm:flex items-center gap-2 text-xs font-bold text-white/90 whitespace-nowrap">
              <span className="tabular-nums">Room {formatCode(room.code)}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{room.connectedPlayerCount} playing</span>
              {room.spectatorCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-[#c8ff3d]">{room.spectatorCount} watching</span>
                </>
              )}
            </div>

            {!connected && (
              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#ffe047] whitespace-nowrap">
                <WifiOff className="w-3.5 h-3.5" />
                Reconnecting
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="sticker-btn min-h-[40px] px-3.5 py-1.5 bg-[#c8ff3d] text-[#14102b] text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Share2 className="w-4 h-4 shrink-0" />
              Share
            </button>

            <button
              type="button"
              onClick={handleLeave}
              aria-label="Leave room"
              className="sticker-btn min-h-[40px] px-3 py-1.5 bg-white text-[#14102b] text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Leave</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => openSetup('watch')}
            className="text-sm font-extrabold text-white/90 hover:text-[#c8ff3d] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer py-2"
          >
            <Eye className="w-4 h-4 shrink-0" />
            Watch live
          </button>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 flex flex-col">
        {errorMsg && (
          <div
            role="status"
            className="mb-4 max-w-xl w-full mx-auto sticker-card-sm bg-[#ffe047] text-[#14102b] px-4 py-3 text-sm font-extrabold flex items-center justify-between gap-3"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              aria-label="Dismiss message"
              className="p-1 rounded-full hover:bg-black/10 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* HOME SCREEN */}
        {screen === 'home' && (
          <div className="flex-1 flex flex-col items-center justify-center py-4 sm:py-10">
            <div className="w-full max-w-lg text-center space-y-6">
              <div className="space-y-3">
                <h1 className="text-4xl sm:text-6xl font-extrabold text-white tracking-tight leading-[1.05] text-balance drop-shadow-[4px_4px_0_#14102b]">
                  Rate the ick. Reveal together. Put the outlier on trial.
                </h1>
                <p className="text-base sm:text-lg font-medium text-white/85 max-w-md mx-auto">
                  Share one link or 6-digit code so every friend can vote, react, drop voice notes, or watch live in real time.
                </p>
              </div>

              <div className="sticker-card p-6 space-y-3.5">
                <button
                  type="button"
                  onClick={() => openSetup('host')}
                  className="sticker-btn w-full min-h-[54px] py-3.5 px-6 bg-[#c8ff3d] text-[#14102b] font-extrabold text-lg whitespace-nowrap"
                >
                  Host a party room
                </button>
                <button
                  type="button"
                  onClick={() => openSetup('join')}
                  className="sticker-btn w-full min-h-[54px] py-3.5 px-6 bg-[#ff5fc8] text-[#14102b] font-extrabold text-lg whitespace-nowrap"
                >
                  Join with code
                </button>
                <button
                  type="button"
                  onClick={() => openSetup('watch')}
                  className="sticker-btn w-full min-h-[48px] py-3 px-6 bg-white text-[#14102b] font-extrabold text-base inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Eye className="w-4 h-4" />
                  Watch a live game
                </button>
              </div>
            </div>
          </div>
        )}

        {/* SETUP SCREEN (HOST / JOIN / WATCH) */}
        {screen === 'setup' && (
          <div className="flex-1 flex flex-col items-center justify-center py-4 sm:py-8">
            <div className="w-full max-w-md sticker-card p-6 sm:p-7 space-y-5 animate-pop-in">
              <div className="text-center space-y-1">
                <h1 className="text-2xl font-extrabold text-[#14102b]">
                  {setupMode === 'host'
                    ? 'Open a new court'
                    : setupMode === 'watch'
                      ? 'Watch a trial live'
                      : 'Enter the court'}
                </h1>
                <p className="text-sm font-medium text-[#14102b]/65">
                  {setupMode === 'host'
                    ? 'We’ll generate a 6-digit code, invite link, and QR code.'
                    : setupMode === 'watch'
                      ? 'See every vote, verdict, reaction, and chat live without slowing down the round.'
                      : 'Join friends to rate each case from 0 to 10.'}
                </p>
              </div>

              <div className="space-y-2">
                <label htmlFor="player-name" className="block text-xs font-extrabold text-[#14102b]">
                  What do we call you?
                </label>
                <input
                  id="player-name"
                  type="text"
                  maxLength={14}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && setupMode === 'host') {
                      handleSubmitSetup();
                    }
                  }}
                  placeholder={setupMode === 'watch' ? 'Viewer (optional)' : 'Your name'}
                  className="sticker-input w-full px-4 py-3 text-base font-extrabold placeholder:font-medium placeholder:text-[#14102b]/40"
                />
              </div>

              {setupMode !== 'host' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[#14102b]">
                      Enter the 6-digit code
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSetupMode(setupMode === 'watch' ? 'join' : 'watch');
                      }}
                      className="text-xs font-extrabold text-[#3b2bff] underline underline-offset-2 cursor-pointer"
                    >
                      {setupMode === 'watch' ? 'Switch to voting' : 'Watch only instead'}
                    </button>
                  </div>

                  <div className="grid grid-cols-6 gap-2">
                    {codeDigits.map((digit, i) => (
                      <input
                        key={i}
                        ref={(el) => {
                          codeInputsRef.current[i] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={digit}
                        aria-label={`Code digit ${i + 1}`}
                        onChange={(e) => handleDigitChange(i, normalizeCode(e.target.value))}
                        onKeyDown={(e) => handleDigitKeyDown(i, e.key)}
                        className="w-full min-w-0 h-14 text-center text-2xl font-extrabold tabular-nums bg-white text-[#14102b] border-[3px] border-[#14102b] rounded-xl focus:outline-none focus:ring-4 focus:ring-[#c8ff3d]"
                      />
                    ))}
                  </div>

                  {/* Live Room Preview */}
                  {enteredCode.length === 6 && (
                    <div className="pt-1 text-center text-xs font-bold">
                      {previewLoading ? (
                        <span className="text-[#14102b]/60">Checking room…</span>
                      ) : roomPreview?.exists ? (
                        <span className="text-[#14102b]">
                          Live now · {roomPreview.playerCount ?? 0} playing
                          {(roomPreview.spectatorCount ?? 0) > 0
                            ? ` · ${roomPreview.spectatorCount} watching`
                            : ''}
                          {' · '}
                          {roomPreview.phase === 'playing'
                            ? `Case #${(roomPreview.round ?? 0) + 1}`
                            : 'In lobby'}
                        </span>
                      ) : roomPreview && !roomPreview.exists ? (
                        <span className="text-[#b91c1c]">
                          No active room found for {formatCode(enteredCode)}. Check the digits or host a new one.
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleSubmitSetup}
                  disabled={connecting}
                  className="sticker-btn flex-1 min-h-[48px] py-3 px-6 bg-[#c8ff3d] text-[#14102b] font-extrabold text-base whitespace-nowrap"
                >
                  {connecting
                    ? 'Connecting…'
                    : setupMode === 'host'
                      ? 'Create room'
                      : setupMode === 'watch'
                        ? 'Watch live'
                        : 'Enter the court'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScreen('home');
                    setErrorMsg('');
                  }}
                  disabled={connecting}
                  className="sticker-btn min-h-[48px] py-3 px-5 bg-white text-[#14102b] font-extrabold text-base inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
              </div>
            </div>
          </div>
        )}

        {/* LOBBY SCREEN */}
        {screen === 'lobby' && room && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5">
              <ShareCard code={room.code} onCopyError={setErrorMsg} />
            </div>

            <div className="lg:col-span-7 space-y-5">
              <section className="sticker-card p-6 space-y-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h1 className="text-2xl font-extrabold text-[#14102b]">
                    {isHost ? 'Waiting for players' : 'Waiting for the host to start'}
                  </h1>
                  <span className="text-sm font-extrabold text-[#14102b]/65 tabular-nums">
                    {room.connectedPlayerCount} {room.connectedPlayerCount === 1 ? 'player' : 'players'}
                    {room.spectatorCount > 0 ? ` · ${room.spectatorCount} watching` : ''}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {room.participants.map((p) => (
                    <div
                      key={p.id}
                      className={`sticker-card-sm px-4 py-3 flex items-center justify-between gap-3 ${
                        p.role === 'spectator'
                          ? 'bg-[#6ce5ff]'
                          : p.isHost
                            ? 'bg-[#c8ff3d]'
                            : 'bg-white'
                      } ${p.connected ? '' : 'opacity-55'}`}
                    >
                      <div className="flex items-center gap-2 font-extrabold text-[#14102b]">
                        {p.isHost && <Crown className="w-4 h-4 shrink-0" />}
                        {p.role === 'spectator' && !p.isHost && <Eye className="w-4 h-4 shrink-0" />}
                        <span>
                          {p.name}
                          {p.id === clientIdRef.current ? ' (you)' : ''}
                        </span>
                      </div>
                      <span className="text-xs font-extrabold text-[#14102b]/70">
                        {p.role === 'spectator' ? 'Viewer' : p.isHost ? 'Host' : 'Player'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-1 space-y-2.5">
                  {isHost ? (
                    <button
                      type="button"
                      onClick={handleStartGame}
                      className="sticker-btn w-full min-h-[54px] py-3.5 px-6 bg-[#c8ff3d] text-[#14102b] font-extrabold text-lg inline-flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Scale className="w-5 h-5" />
                      Start the trial
                    </button>
                  ) : (
                    <p className="text-center text-sm font-bold text-[#14102b]/70 py-2">
                      The court opens as soon as the host hits Start.
                    </p>
                  )}
                </div>
              </section>

              <GroupChat
                messages={room.messages}
                clientId={clientIdRef.current}
                isHost={isHost}
                connected={connected}
                onSendText={handleSendText}
                onSendAudio={handleSendAudio}
                onDelete={handleDeleteMsg}
              />
            </div>
          </div>
        )}

        {/* LIVE GAME SCREEN */}
        {screen === 'game' && room && (
          <div className="space-y-4">
            {/* Mobile Court / Chat Segmented Switcher */}
            <div className="lg:hidden grid grid-cols-2 gap-2 p-1.5 bg-[#14102b] rounded-full">
              <button
                type="button"
                onClick={() => setMobileTab('court')}
                className={`min-h-[42px] rounded-full text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  mobileTab === 'court' ? 'bg-[#c8ff3d] text-[#14102b]' : 'text-white/80'
                }`}
              >
                <Users className="w-4 h-4" />
                Court · <span className="tabular-nums">{room.votedCount}/{room.connectedPlayerCount || room.playerCount}</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('chat')}
                className={`min-h-[42px] rounded-full text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  mobileTab === 'chat' ? 'bg-[#ff5fc8] text-[#14102b]' : 'text-white/80'
                }`}
              >
                <MessageSquare className="w-4 h-4" />
                Chat{unreadChat > 0 ? ` (${unreadChat})` : ''}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className={`lg:col-span-7 ${mobileTab === 'court' ? 'block' : 'hidden lg:block'}`}>
                <CourtStage
                  room={room}
                  clientId={clientIdRef.current}
                  role={myRole}
                  isHost={isHost}
                  onLockVote={handleLockVote}
                  onReveal={handleReveal}
                  onNextCase={handleNextCase}
                  onSubmitCustomCase={handleCustomCase}
                  onRestartTimer={handleRestartTimer}
                  onReact={handleReact}
                  onSwitchRole={handleSwitchRole}
                  onTickLastSeconds={playTickSound}
                />
              </div>

              <div className={`lg:col-span-5 lg:sticky lg:top-4 ${mobileTab === 'chat' ? 'block' : 'hidden lg:block'}`}>
                <GroupChat
                  messages={room.messages}
                  clientId={clientIdRef.current}
                  isHost={isHost}
                  connected={connected}
                  onSendText={handleSendText}
                  onSendAudio={handleSendAudio}
                  onDelete={handleDeleteMsg}
                />
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Share Modal */}
      {showShareModal && room && (
        <div
          className="fixed inset-0 z-50 bg-[#14102b]/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Share room"
          onClick={() => setShowShareModal(false)}
        >
          <div
            className="sticker-card w-full max-w-md p-6 relative animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowShareModal(false)}
              aria-label="Close share dialog"
              className="absolute top-4 right-4 w-9 h-9 rounded-full border-2 border-[#14102b] bg-white flex items-center justify-center hover:bg-[#c8ff3d] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4 text-[#14102b]" />
            </button>
            <ShareCard code={room.code} compact onCopyError={setErrorMsg} />
          </div>
        </div>
      )}
    </div>
  );
}
