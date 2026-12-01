'use client';

import { CheckCircle2, Landmark, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

export function AuthSplitLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen bg-[var(--background)] lg:grid-cols-2">
      {/* Left Brand Showcase (Desktop) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-950 p-10 text-white lg:flex">
        <div className="pointer-events-none absolute -left-20 -top-20 h-72 w-72 rounded-full bg-emerald-500/15 blur-3xl" />
        <div className="pointer-events-none absolute bottom-10 right-0 h-64 w-64 rounded-full bg-sky-500/10 blur-3xl" />

        <Link href="/" className="relative flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 shadow-sm">
            <Landmark className="h-5 w-5" />
          </div>
          <span className="text-xl font-bold tracking-tight">NovaBank</span>
        </Link>

        <div className="relative max-w-md space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            256-bit Encrypted Banking Portal
          </div>
          <h2 className="text-3xl font-bold leading-tight tracking-tight">
            Your money, protected by double-entry precision.
          </h2>
          <p className="text-sm leading-relaxed text-slate-300">
            Manage savings and current accounts, issue virtual debit cards, schedule recurring
            transfers, and track real-time spending insights from one unified workspace.
          </p>
          <ul className="space-y-3 text-sm text-slate-200">
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              Instant INR transfers with step-up verification
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              Real-time card freeze &amp; custom spend limits
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              Argon2id authentication &amp; TOTP 2FA support
            </li>
          </ul>
        </div>

        <div className="relative text-xs text-slate-400">
          NovaBank · Simulated INR banking environment for portfolio &amp; learning use.
        </div>
      </aside>

      {/* Right Form Panel */}
      <section className="flex items-center justify-center px-4 py-12 sm:px-8">{children}</section>
    </main>
  );
}
