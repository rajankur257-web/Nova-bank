'use client';

import {
  Activity,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileText,
  Landmark,
  Lock,
  Moon,
  PieChart,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Wifi,
} from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/auth-context';
import { formatPaise } from '@/lib/money-ui';
import { useTheme } from '@/lib/theme-context';

const FEATURES = [
  {
    icon: Send,
    title: 'Instant INR Transfers',
    description:
      'Send money in milliseconds with idempotent protection, saved payees, and live balance updates.',
  },
  {
    icon: CreditCard,
    title: 'Smart Virtual Cards',
    description:
      'Issue tokenized virtual cards in one click. Freeze, unfreeze, and customize daily or per-transaction limits anytime.',
  },
  {
    icon: CalendarClock,
    title: 'Automated Payments',
    description:
      'Schedule recurring transfers for rent, subscriptions, or SIPs with automatic execution and full history.',
  },
  {
    icon: PieChart,
    title: 'Insights & Budgets',
    description:
      'Track category spending, set monthly budgets, and view a 30-day cash-flow forecast powered by your ledger.',
  },
  {
    icon: FileText,
    title: 'Verified Statements',
    description:
      'Generate and download clean PDF and CSV account statements for any date range in seconds.',
  },
  {
    icon: ShieldCheck,
    title: 'Multi-Layer Security',
    description:
      'Protected by Argon2id password hashing, TOTP authenticator 2FA, step-up verification, and session controls.',
  },
] as const;

export default function HomePage() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      {/* Sticky Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--background)]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-foreground)] shadow-sm">
              <Landmark className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight">NovaBank</span>
          </Link>

          <nav className="hidden items-center gap-7 text-sm font-medium text-[var(--muted-foreground)] md:flex">
            <a href="#features" className="transition-colors hover:text-[var(--foreground)]">
              Features
            </a>
            <a href="#cards" className="transition-colors hover:text-[var(--foreground)]">
              Virtual Cards
            </a>
            <a href="#security" className="transition-colors hover:text-[var(--foreground)]">
              Security
            </a>
            <Link href="/admin" className="transition-colors hover:text-[var(--foreground)]">
              Console
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle color theme"
              onClick={toggleTheme}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            {user ? (
              <Link href="/dashboard">
                <Button variant="accent">
                  Dashboard
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            ) : (
              <>
                <Link href="/login">
                  <Button variant="ghost">Sign in</Button>
                </Link>
                <Link href="/register">
                  <Button variant="accent">Open account</Button>
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section className="hero-glow border-b border-[var(--border)]">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-16 lg:grid-cols-12 lg:py-24">
            <div className="space-y-6 lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium shadow-xs">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Next-Generation Digital Banking · INR</span>
              </div>

              <h1 className="text-4xl font-bold tracking-tight sm:text-5xl lg:text-[3.25rem] lg:leading-[1.1]">
                Banking built for speed, clarity, and{' '}
                <span className="text-[var(--accent)]">absolute precision.</span>
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-[var(--muted-foreground)] sm:text-lg">
                Send instant INR transfers with step-up verification, control virtual debit cards in
                real time, automate recurring payments, and track every rupee with double-entry
                ledger accuracy.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {user ? (
                  <Link href="/dashboard">
                    <Button size="lg" variant="accent">
                      Go to Dashboard
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                ) : (
                  <>
                    <Link href="/register">
                      <Button size="lg" variant="accent">
                        Open Free Account
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                    </Link>
                    <Link href="/login">
                      <Button size="lg" variant="outline">
                        Sign in to Portal
                      </Button>
                    </Link>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-[var(--muted-foreground)]">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />
                  Zero hidden fees
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />
                  Instant ledger settlement
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />
                  TOTP 2FA &amp; step-up auth
                </span>
              </div>
            </div>

            {/* Layered Banking Showcase */}
            <div id="cards" className="relative lg:col-span-6">
              <div className="space-y-4">
                {/* Realistic Metallic Virtual Card */}
                <div className="relative overflow-hidden rounded-2xl border border-emerald-400/20 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-950 p-6 text-white shadow-xl">
                  <div className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-emerald-500/20 blur-2xl" />
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Landmark className="h-5 w-5 text-emerald-400" />
                      <span className="text-sm font-semibold tracking-wide">NovaBank</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                        Platinum Virtual
                      </span>
                      <Wifi className="h-4 w-4 rotate-90 text-slate-300" />
                    </div>
                  </div>

                  <div className="my-6 flex items-center gap-3">
                    <div className="h-8 w-11 rounded-md border border-amber-200/40 bg-gradient-to-br from-amber-200/80 via-amber-300/60 to-amber-500/70" />
                    <span className="text-xs uppercase tracking-widest text-slate-400">
                      Contactless Enabled
                    </span>
                  </div>

                  <div className="font-mono text-lg tracking-[0.22em] text-slate-100 sm:text-xl">
                    •••• &nbsp;•••• &nbsp;•••• &nbsp;4829
                  </div>

                  <div className="mt-5 flex items-end justify-between text-xs">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Cardholder
                      </div>
                      <div className="mt-0.5 font-medium tracking-wide text-slate-100">
                        NOVABANK MEMBER
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Valid Thru
                      </div>
                      <div className="mt-0.5 font-mono font-medium text-slate-100">08/29</div>
                    </div>
                  </div>
                </div>

                {/* Live Account Overview Card */}
                <Card className="shadow-lg">
                  <CardContent className="space-y-4 p-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-medium text-[var(--muted-foreground)]">
                          Primary Savings Balance
                        </div>
                        <div className="tabular-money mt-0.5 text-2xl font-bold tracking-tight sm:text-3xl">
                          {formatPaise('5000000', 'INR')}
                        </div>
                      </div>
                      <Badge variant="success">+14.2% this month</Badge>
                    </div>

                    <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--muted)]/40">
                      <div className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                            <ArrowDownLeft className="h-3.5 w-3.5" />
                          </div>
                          <div>
                            <div className="font-medium">Direct Salary Credit</div>
                            <div className="text-[var(--muted-foreground)]">Instant NEFT</div>
                          </div>
                        </div>
                        <span className="tabular-money font-semibold text-emerald-600 dark:text-emerald-400">
                          +{formatPaise('7500000', 'INR')}
                        </span>
                      </div>

                      <div className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--secondary)] text-[var(--foreground)]">
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </div>
                          <div>
                            <div className="font-medium">Diya Patel</div>
                            <div className="text-[var(--muted-foreground)]">Instant Transfer</div>
                          </div>
                        </div>
                        <span className="tabular-money font-semibold">
                          -{formatPaise('50000', 'INR')}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </section>

        {/* Trust Metrics Strip */}
        <section className="border-b border-[var(--border)] bg-[var(--card)]">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-6 px-6 py-8 md:grid-cols-4">
            <div>
              <div className="text-2xl font-bold tracking-tight">&lt; 200ms</div>
              <div className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                Atomic ledger settlement
              </div>
            </div>
            <div>
              <div className="text-2xl font-bold tracking-tight">AES-256-GCM</div>
              <div className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                Encrypted PII at rest
              </div>
            </div>
            <div>
              <div className="text-2xl font-bold tracking-tight">100%</div>
              <div className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                Double-entry reconciled
              </div>
            </div>
            <div>
              <div className="text-2xl font-bold tracking-tight">24/7</div>
              <div className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                Real-time risk &amp; fraud checks
              </div>
            </div>
          </div>
        </section>

        {/* Features Bento Grid */}
        <section id="features" className="mx-auto max-w-6xl px-6 py-16 sm:py-20">
          <div className="mb-10 max-w-2xl space-y-2">
            <Badge variant="secondary">Everything You Need</Badge>
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Complete control over your money.
            </h2>
            <p className="text-sm text-[var(--muted-foreground)] sm:text-base">
              Built from the ground up with real-time observability, strict authorization, and
              modern personal finance tools.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <Card key={feature.title} className="transition-shadow hover:shadow-md">
                  <CardHeader>
                    <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                      <Icon className="h-5 w-5" />
                    </div>
                    <CardTitle className="text-lg">{feature.title}</CardTitle>
                    <CardDescription className="leading-relaxed">
                      {feature.description}
                    </CardDescription>
                  </CardHeader>
                </Card>
              );
            })}
          </div>
        </section>

        {/* Security & Integrity Section */}
        <section id="security" className="mx-auto max-w-6xl px-6 pb-20">
          <div className="overflow-hidden rounded-3xl border border-[var(--border)] bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950 p-8 text-white shadow-xl sm:p-12">
            <div className="grid items-center gap-8 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                  <Lock className="h-3.5 w-3.5" />
                  Zero-Trust Security Architecture
                </div>
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                  Every transaction verified, locked, and audit-chained.
                </h2>
                <p className="max-w-xl text-sm leading-relaxed text-slate-300">
                  NovaBank enforces server-side ownership checks, idempotent transfer keys, step-up
                  authentication for sensitive actions, and tamper-evident SHA-256 audit logs across
                  every money movement.
                </p>
                <div className="flex flex-wrap gap-3 pt-2">
                  <Link href="/register">
                    <Button variant="accent" size="lg">
                      Get Started Now
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                  <Link href="/admin">
                    <Button
                      variant="outline"
                      size="lg"
                      className="border-slate-700 bg-slate-800/60 text-white hover:bg-slate-800 hover:text-white"
                    >
                      <Activity className="h-4 w-4" />
                      Operations Console
                    </Button>
                  </Link>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:col-span-5">
                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="text-xs font-semibold text-emerald-300">Double-Entry Ledger</div>
                  <p className="mt-1 text-xs text-slate-300">
                    Append-only journals where debits always equal credits.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="text-xs font-semibold text-emerald-300">Idempotent API</div>
                  <p className="mt-1 text-xs text-slate-300">
                    Safe retries ensure transfers never execute twice.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="text-xs font-semibold text-emerald-300">TOTP &amp; Step-Up</div>
                  <p className="mt-1 text-xs text-slate-300">
                    Extra verification before high-risk transfers &amp; card actions.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="text-xs font-semibold text-emerald-300">Hash-Chained Audit</div>
                  <p className="mt-1 text-xs text-slate-300">
                    Cryptographically linked trail for compliance review.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--border)] bg-[var(--card)]">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-4 px-6 py-8 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Landmark className="h-4 w-4 text-[var(--accent)]" />
            <span className="text-sm font-semibold">NovaBank</span>
            <span className="text-xs text-[var(--muted-foreground)]">
              · Simulated INR environment for portfolio &amp; learning use only.
            </span>
          </div>
          <div className="flex items-center gap-5 text-xs text-[var(--muted-foreground)]">
            <Link href="/login" className="hover:text-[var(--foreground)]">
              Sign in
            </Link>
            <Link href="/register" className="hover:text-[var(--foreground)]">
              Open Account
            </Link>
            <Link href="/admin" className="hover:text-[var(--foreground)]">
              Admin Console
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
