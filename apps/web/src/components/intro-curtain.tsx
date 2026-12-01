'use client';

import { Landmark, Play, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

export function IntroCurtain({ visible, onDone }: { visible: boolean; onDone: () => void }) {
  const [beat, setBeat] = useState<0 | 1 | 2>(0);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    if (!visible) return undefined;
    setBeat(0);
    setExiting(false);

    const t1 = window.setTimeout(() => setBeat(1), 950);
    const t2 = window.setTimeout(() => setBeat(2), 2050);
    const t3 = window.setTimeout(() => setExiting(true), 2750);
    const t4 = window.setTimeout(() => onDone(), 3250);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(t4);
    };
  }, [visible, onDone]);

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-label="NovaBank introduction"
      className={`fixed inset-0 z-50 flex flex-col justify-between overflow-hidden bg-slate-950 text-white transition-all duration-500 ease-out ${
        exiting ? 'pointer-events-none scale-105 opacity-0 blur-sm' : 'scale-100 opacity-100'
      }`}
    >
      {/* Ambient Cinematic Light Fields */}
      <div className="animate-orb-drift pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-emerald-500/25 blur-3xl" />
      <div className="animate-orb-drift pointer-events-none absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-sky-500/20 blur-3xl" />
      <div className="animate-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-emerald-400/10 to-transparent" />

      {/* Top Bar */}
      <div className="relative flex items-center justify-between px-6 py-5 sm:px-10">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-emerald-300">
          <Play className="h-3.5 w-3.5 fill-emerald-400 text-emerald-400" />
          <span>NovaBank Experience</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setExiting(true);
            window.setTimeout(onDone, 320);
          }}
          className="border border-white/15 bg-white/5 text-xs text-slate-200 hover:bg-white/15 hover:text-white"
        >
          Skip Intro
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Center Kinetic Stage */}
      <div className="relative mx-auto flex max-w-3xl flex-col items-center px-6 text-center">
        {/* Concentric Animated Emblem */}
        <div className="relative mb-8 flex items-center justify-center">
          <span className="animate-beacon absolute h-28 w-28 rounded-full border border-emerald-400/30" />
          <span className="absolute h-24 w-24 rounded-full bg-emerald-500/15 blur-xl" />
          <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-400/40 bg-gradient-to-br from-emerald-400 to-emerald-600 text-slate-950 shadow-2xl transition-transform duration-700">
            <Landmark className="h-8 w-8" />
          </div>
        </div>

        {/* Beat 0: Brand Reveal */}
        <div
          className={`transition-all duration-500 ${
            beat === 0 ? 'translate-y-0 opacity-100' : '-translate-y-3 opacity-90'
          }`}
        >
          <div className="text-3xl font-bold tracking-[0.28em] text-white sm:text-5xl">
            NOVABANK
          </div>
        </div>

        {/* Beat 1: 3-Pillar Kinetic Tagline */}
        <div
          className={`mt-6 flex flex-wrap items-center justify-center gap-3 transition-all duration-500 ${
            beat >= 1 ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
          }`}
        >
          <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-4 py-1.5 text-xs font-semibold tracking-wider text-emerald-300">
            INSTANT INR TRANSFERS
          </span>
          <span className="rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-semibold tracking-wider text-slate-200">
            3D VIRTUAL CARDS
          </span>
          <span className="rounded-full border border-sky-400/30 bg-sky-500/10 px-4 py-1.5 text-xs font-semibold tracking-wider text-sky-300">
            ZERO-TRUST SECURITY
          </span>
        </div>

        {/* Beat 2: Final Headline */}
        <div
          className={`mt-6 flex items-center gap-2 text-sm font-medium text-slate-300 transition-all duration-500 sm:text-base ${
            beat >= 2 ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
          }`}
        >
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          <span>Engineered for speed, clarity, and absolute precision</span>
          <Sparkles className="h-4 w-4 text-emerald-400" />
        </div>
      </div>

      {/* Bottom Video Timeline Progress Bar */}
      <div className="relative px-6 pb-8 sm:px-10">
        <div className="mx-auto max-w-xl space-y-2">
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
            <div className="animate-intro-progress h-full rounded-full bg-gradient-to-r from-emerald-400 via-teal-300 to-sky-400" />
          </div>
        </div>
      </div>
    </div>
  );
}
