import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Eye, Link2, Share2 } from 'lucide-react';
import { formatCode } from '../lib/cases';
import { getShareUrl } from '../lib/socket';

interface ShareCardProps {
  code: string;
  compact?: boolean;
  onCopyError?: (msg: string) => void;
}

export function ShareCard({ code, compact = false, onCopyError }: ShareCardProps) {
  const [copied, setCopied] = useState<'code' | 'link' | 'watch' | null>(null);
  const joinUrl = getShareUrl(code, 'player');
  const watchUrl = getShareUrl(code, 'spectator');
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isPrivatePreview =
    hostname.startsWith('ais-dev-') ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.includes('aistudio.google.com');

  const copyText = async (value: string, kind: 'code' | 'link' | 'watch') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 2000);
    } catch {
      onCopyError?.('Copy blocked — read the code or copy the URL directly.');
    }
  };

  const handleNativeShare = async () => {
    try {
      await navigator.share({
        title: `Join Ick Court (${formatCode(code)})`,
        text: `Come rate dating scenarios live in Ick Court. Room code: ${formatCode(code)}`,
        url: joinUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  return (
    <div className={compact ? 'space-y-4' : 'sticker-card p-6 space-y-5'}>
      <div className="text-center">
        <p className="text-xs font-bold tracking-wide text-[#14102b]/65">
          Share this room code
        </p>
        <div
          className="mt-1 text-5xl sm:text-6xl font-extrabold tracking-[0.08em] text-[#14102b] tabular-nums select-all"
          aria-label={`Room code ${code.split('').join(' ')}`}
        >
          {formatCode(code)}
        </div>
      </div>

      {isPrivatePreview && (
        <div
          role="note"
          className="rounded-xl border-2 border-[#14102b] bg-[#ffe047] px-3.5 py-2.5 text-left text-xs font-bold text-[#14102b] leading-snug"
        >
          You’re on the private preview link — friends will see “Page not found.” Publish the app and open the public URL first, then share this code or invite link.
        </div>
      )}

      <div className="flex flex-col items-center gap-2">
        <div className="bg-white border-[3px] border-[#14102b] rounded-2xl p-3 shadow-[4px_4px_0_#14102b]">
          <QRCodeSVG
            value={joinUrl}
            size={compact ? 148 : 168}
            level="M"
            fgColor="#14102b"
            bgColor="#ffffff"
          />
        </div>
        <p className="text-xs font-medium text-[#14102b]/70">
          Scan with a phone camera to join live
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => copyText(joinUrl, 'link')}
          className="sticker-btn min-h-[44px] px-4 py-2.5 bg-[#c8ff3d] text-[#14102b] font-extrabold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {copied === 'link' ? <Check className="w-4 h-4 shrink-0" /> : <Link2 className="w-4 h-4 shrink-0" />}
          {copied === 'link' ? 'Link copied' : 'Copy invite link'}
        </button>

        <button
          type="button"
          onClick={() => copyText(code, 'code')}
          className="sticker-btn min-h-[44px] px-4 py-2.5 bg-white text-[#14102b] font-extrabold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {copied === 'code' ? <Check className="w-4 h-4 shrink-0" /> : <Copy className="w-4 h-4 shrink-0" />}
          {copied === 'code' ? 'Code copied' : 'Copy code'}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
        <button
          type="button"
          onClick={() => copyText(watchUrl, 'watch')}
          className="sticker-btn min-h-[42px] px-4 py-2 bg-[#ff5fc8] text-[#14102b] font-extrabold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {copied === 'watch' ? <Check className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
          {copied === 'watch' ? 'Viewer link copied' : 'Copy live viewer link'}
        </button>

        {canNativeShare && (
          <button
            type="button"
            onClick={handleNativeShare}
            className="sticker-btn min-h-[42px] px-4 py-2 bg-[#6ce5ff] text-[#14102b] font-extrabold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <Share2 className="w-4 h-4 shrink-0" />
            Share
          </button>
        )}
      </div>

      <p className="text-center text-xs font-medium text-[#14102b]/60">
        Anyone with the viewer link can watch live votes, verdicts, and chat without delaying the round.
      </p>
    </div>
  );
}
