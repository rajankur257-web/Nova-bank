'use client';

import { Check, Copy, Eye, EyeOff, Landmark, Lock, RotateCw, Wifi } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface VirtualCard3DProps {
  id: string;
  last4: string;
  cardToken: string;
  status: 'active' | 'frozen' | 'cancelled';
  createdAt?: string;
  cardholderName?: string;
  showControls?: boolean;
  className?: string;
}

/**
 * Derives deterministic, non-persisted simulated display digits strictly for UI preview.
 * Real PANs and CVVs are never stored or transmitted by NovaBank.
 */
function derivePreviewDigits(seed: string): { mid8: string; cvv: string } {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const n1 = Math.abs(hash) % 100000000;
  const n2 = (Math.abs(Math.imul(hash ^ 0x9e3779b9, 2654435761)) % 900) + 100;
  return {
    mid8: n1.toString().padStart(8, '0'),
    cvv: n2.toString(),
  };
}

function formatExpiry(createdAt?: string): string {
  const base = createdAt ? new Date(createdAt) : new Date();
  const validDate = Number.isNaN(base.getTime()) ? new Date() : base;
  const month = String(validDate.getUTCMonth() + 1).padStart(2, '0');
  const year = String((validDate.getUTCFullYear() + 4) % 100).padStart(2, '0');
  return `${month}/${year}`;
}

export function VirtualCard3D({
  id,
  last4,
  cardToken,
  status,
  createdAt,
  cardholderName = 'NOVABANK MEMBER',
  showControls = true,
  className,
}: VirtualCard3DProps) {
  const [flipped, setFlipped] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50 });

  const frozen = status === 'frozen';
  const cancelled = status === 'cancelled';
  const { mid8, cvv } = derivePreviewDigits(`${id}:${last4}`);
  const expiry = formatExpiry(createdAt);

  const formattedNumber = revealed
    ? `4000  00${mid8.slice(0, 2)}  ${mid8.slice(2, 6)}  ${last4}`
    : `••••  ••••  ••••  ${last4}`;

  function handleMouseMove(e: MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const ry = (x - 0.5) * 14;
    const rx = (0.5 - y) * 14;
    setTilt({ rx, ry, gx: x * 100, gy: y * 100 });
  }

  function handleMouseLeave() {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 50 });
  }

  async function handleCopy() {
    try {
      const valueToCopy = revealed
        ? `400000${mid8.slice(0, 6)}${last4}`
        : `•••• •••• •••• ${last4}`;
      await navigator.clipboard.writeText(valueToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in non-secure contexts
    }
  }

  const surfaceGradient = frozen
    ? 'from-slate-700 via-slate-800 to-slate-900 border-sky-300/25'
    : cancelled
      ? 'from-zinc-800 via-zinc-900 to-black border-zinc-600/30 opacity-75'
      : 'from-slate-900 via-emerald-950 to-slate-950 border-emerald-400/25';

  return (
    <div className={cn('space-y-3', className)}>
      {/* 3D Interactive Card Viewport */}
      <div
        className="perspective-1000 group cursor-pointer select-none"
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onClick={() => setFlipped((prev) => !prev)}
        role="button"
        tabIndex={0}
        aria-label={`Interactive virtual card ending ${last4}. Click to flip card.`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setFlipped((prev) => !prev);
          }
        }}
      >
        <div
          className="transition-transform duration-200 ease-out"
          style={{
            transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          }}
        >
          <div
            className={cn(
              'preserve-3d relative h-56 w-full transition-transform duration-700 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] sm:h-60',
              flipped && 'rotate-y-180',
            )}
          >
            {/* FRONT FACE */}
            <div
              className={cn(
                'backface-hidden absolute inset-0 flex flex-col justify-between overflow-hidden rounded-2xl border bg-gradient-to-br p-6 text-white shadow-xl',
                surfaceGradient,
              )}
            >
              {/* Dynamic Cursor Glare */}
              <div
                className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                style={{
                  background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(52, 211, 153, 0.22), transparent 55%)`,
                }}
              />

              {/* Metallic Shimmer Sweep */}
              {!frozen && !cancelled && (
                <div className="animate-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent" />
              )}

              {/* Frozen Overlay */}
              {frozen && (
                <div className="pointer-events-none absolute inset-0 bg-sky-950/35 backdrop-blur-[1px]" />
              )}

              {/* Top Row */}
              <div className="relative flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                    <Landmark className="h-4 w-4" />
                  </div>
                  <span className="text-sm font-semibold tracking-wide">NovaBank</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    variant={frozen ? 'destructive' : cancelled ? 'secondary' : 'success'}
                    className="uppercase tracking-wider"
                  >
                    {frozen && <Lock className="mr-1 h-3 w-3" />}
                    {status}
                  </Badge>
                  <Wifi className="h-4 w-4 rotate-90 text-slate-300" />
                </div>
              </div>

              {/* EMV Chip Row */}
              <div className="relative flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="relative h-8 w-11 overflow-hidden rounded-md border border-amber-200/50 bg-gradient-to-br from-amber-200/90 via-amber-300/70 to-amber-500/80 shadow-inner">
                    <div className="absolute inset-x-0 top-1/2 h-px bg-amber-900/30" />
                    <div className="absolute inset-y-0 left-1/3 w-px bg-amber-900/30" />
                    <div className="absolute inset-y-0 right-1/3 w-px bg-amber-900/30" />
                  </div>
                  <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-slate-300">
                    Platinum Virtual
                  </span>
                </div>
                <span className="text-[10px] text-slate-400">Click to flip</span>
              </div>

              {/* Card Number */}
              <div className="relative font-mono text-lg tracking-[0.18em] text-slate-50 sm:text-xl">
                {formattedNumber}
              </div>

              {/* Bottom Metadata Row */}
              <div className="relative flex items-end justify-between text-xs">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Cardholder
                  </div>
                  <div className="mt-0.5 max-w-[170px] truncate font-medium uppercase tracking-wide text-slate-100">
                    {cardholderName}
                  </div>
                </div>
                <div className="flex items-end gap-5">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Valid Thru
                    </div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-100">{expiry}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">CVV</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-100">
                      {revealed ? cvv : '•••'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* BACK FACE */}
            <div
              className={cn(
                'backface-hidden rotate-y-180 absolute inset-0 flex flex-col justify-between overflow-hidden rounded-2xl border bg-gradient-to-br py-5 text-white shadow-xl',
                surfaceGradient,
              )}
            >
              {/* Magnetic Stripe */}
              <div className="h-10 w-full bg-slate-950/90 shadow-inner" />

              {/* Signature & CVV Strip */}
              <div className="space-y-2 px-6">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex h-9 flex-1 items-center rounded bg-slate-200/90 px-3 font-mono text-xs italic text-slate-700">
                    Authorized Virtual Signature
                  </div>
                  <div className="flex h-9 min-w-[74px] flex-col items-center justify-center rounded bg-white px-3 text-slate-900">
                    <span className="text-[8px] font-bold uppercase tracking-wider text-slate-500">
                      CVV
                    </span>
                    <span className="font-mono text-sm font-bold leading-none">
                      {revealed ? cvv : '•••'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>Expires: {expiry}</span>
                  <span>Number: {formattedNumber}</span>
                </div>
              </div>

              {/* Token Footer */}
              <div className="flex items-center justify-between px-6 text-[10px] text-slate-400">
                <span className="font-mono">Token: {cardToken.slice(0, 18)}…</span>
                <span>Tokenized preview · Click to flip</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Controls Bar */}
      {showControls && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--muted)]/50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setRevealed((prev) => !prev)}
            >
              {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {revealed ? 'Hide Details' : 'Reveal Details'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setFlipped((prev) => !prev)}
            >
              <RotateCw className="h-3.5 w-3.5" />
              {flipped ? 'Show Front' : 'Flip for CVV'}
            </Button>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={handleCopy}>
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy
              </>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
