import { useEffect, useRef, useState } from 'react';
import { Mic, Send, Square, Trash2 } from 'lucide-react';
import type { ChatMessage } from '../types';

interface GroupChatProps {
  messages: ChatMessage[];
  clientId: string;
  isHost: boolean;
  connected: boolean;
  onSendText: (text: string) => void;
  onSendAudio: (dataUrl: string, durationSec: number) => void;
  onDelete: (messageId: string) => void;
}

const MAX_AUDIO_DATA_URL_LENGTH = 360_000;
const MAX_RECORD_SECONDS = 15;

export function GroupChat({
  messages,
  clientId,
  isHost,
  connected,
  onSendText,
  onSendAudio,
  onDelete,
}: GroupChatProps) {
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);

  const logRef = useRef<HTMLDivElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!logRef.current) return;
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleSend = () => {
    const clean = draft.trim();
    if (!clean || !connected) return;
    onSendText(clean);
    setDraft('');
    setNote('');
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const toggleRecording = async () => {
    if (recording) {
      stopRecording();
      return;
    }
    if (!connected) {
      setNote('Reconnecting to room… wait a second to record.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setNote('Microphone recording isn’t supported in this browser.');
      return;
    }

    try {
      setNote('');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const parts: BlobPart[] = [];
      const preferredType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : undefined;
      const recorder = new MediaRecorder(
        stream,
        preferredType ? { mimeType: preferredType, audioBitsPerSecond: 16000 } : { audioBitsPerSecond: 16000 }
      );
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setRecordSecs(0);
      setRecording(true);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) parts.push(e.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const durationSec = Math.max(1, Math.min(MAX_RECORD_SECONDS, Math.round((Date.now() - startedAtRef.current) / 1000)));
        const mimeType = (recorder.mimeType || 'audio/webm').split(';')[0];
        recorderRef.current = null;
        setRecording(false);
        setRecordSecs(0);
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (parts.length === 0) return;

        const blob = new Blob(parts, { type: mimeType });
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          if (!result.startsWith('data:audio/')) {
            setNote('Could not process voice note.');
            return;
          }
          if (result.length > MAX_AUDIO_DATA_URL_LENGTH) {
            setNote('Voice note was too large — try a shorter clip.');
            return;
          }
          onSendAudio(result, durationSec);
        };
        reader.readAsDataURL(blob);
      };

      recorder.start();
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setRecordSecs(elapsed);
        if (elapsed >= MAX_RECORD_SECONDS) {
          stopRecording();
        }
      }, 250);
    } catch {
      setRecording(false);
      setRecordSecs(0);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setNote('Mic blocked or unavailable. Allow microphone access to send voice notes.');
    }
  };

  return (
    <section className="sticker-card p-5 flex flex-col h-full min-h-[380px] max-h-[680px]">
      <div className="flex items-baseline justify-between gap-3 pb-3 border-b-2 border-[#14102b]/10">
        <h2 className="text-lg font-extrabold text-[#14102b] tracking-tight">
          The group chat
        </h2>
        <span className="text-xs font-bold text-[#14102b]/60 tabular-nums whitespace-nowrap">
          {messages.length} {messages.length === 1 ? 'message' : 'messages'}
        </span>
      </div>

      <div
        ref={logRef}
        className="ick-scroll flex-1 overflow-y-auto py-3 space-y-3 min-h-[200px]"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center px-4 py-8">
            <p className="text-sm font-medium text-[#14102b]/55 max-w-[240px]">
              Nothing spilled yet. Drop a hot take or hold the mic for a quick voice note.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.senderId === clientId;
            const canDelete = isMine || isHost;
            return (
              <div
                key={m.id}
                className={`animate-pop-in flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1.5 mb-1 px-1 text-xs text-[#14102b]/60 font-bold">
                  <span>{m.senderName}{isMine ? ' (you)' : ''}</span>
                  {m.role === 'spectator' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>viewer</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-medium">
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </span>
                </div>

                <div
                  className={`max-w-[92%] rounded-2xl border-[2.5px] border-[#14102b] px-3.5 py-2 shadow-[2px_2px_0_#14102b] flex items-start gap-2 ${
                    isMine ? 'bg-[#c8ff3d]' : 'bg-white'
                  }`}
                >
                  <div className="min-w-0 flex-1 break-words text-sm font-medium text-[#14102b] leading-snug">
                    {m.audio ? (
                      <div className="space-y-1">
                        <audio controls src={m.audio} className="w-[220px] max-w-full h-9" />
                        {m.durationSec ? (
                          <div className="text-[11px] font-bold text-[#14102b]/65 tabular-nums">
                            Voice note · {m.durationSec}s
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <span>{m.text}</span>
                    )}
                  </div>

                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(m.id)}
                      aria-label="Delete message"
                      className="shrink-0 p-1 rounded-full text-[#14102b]/55 hover:text-[#14102b] hover:bg-black/10 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="pt-3 border-t-2 border-[#14102b]/10 space-y-2">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSend();
              }
            }}
            maxLength={300}
            aria-label="Message"
            placeholder={connected ? 'Spill your take…' : 'Reconnecting…'}
            disabled={!connected}
            className="sticker-input flex-1 min-w-0 px-4 py-2.5 text-sm font-bold placeholder:font-medium placeholder:text-[#14102b]/45"
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={!connected || !draft.trim()}
            aria-label="Send message"
            className="sticker-btn min-w-[44px] min-h-[44px] px-3.5 bg-[#c8ff3d] text-[#14102b] inline-flex items-center justify-center shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={toggleRecording}
            disabled={!connected && !recording}
            className={`sticker-btn min-h-[40px] px-4 py-1.5 text-xs font-extrabold inline-flex items-center gap-2 whitespace-nowrap ${
              recording ? 'bg-[#ff5fc8] text-[#14102b]' : 'bg-white text-[#14102b]'
            }`}
          >
            {recording ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop &amp; send · <span className="tabular-nums">{recordSecs}s / {MAX_RECORD_SECONDS}s</span>
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5" />
                Voice note
              </>
            )}
          </button>

          <p className="text-[11px] font-medium text-[#14102b]/55" role="status">
            {note || 'Live for everyone in this room'}
          </p>
        </div>
      </div>
    </section>
  );
}
