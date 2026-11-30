'use client';

import { ArrowRight, Landmark, Moon, ShieldCheck, Sun } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/auth-context';
import { formatPaise } from '@/lib/money-ui';
import { useTheme } from '@/lib/theme-context';

export default function HomePage() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <div className="mx-auto flex max-w-6xl flex-col gap-12 px-6 py-10">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-foreground)]">
              <Landmark className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight">NovaBank</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle color theme"
              onClick={toggleTheme}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <Link href="/login">
              <Button variant="outline">Sign in</Button>
            </Link>
            <Link href="/register">
              <Button>Open account</Button>
            </Link>
          </div>
        </header>

        <section className="grid items-center gap-8 lg:grid-cols-2">
          <div className="space-y-5">
            <Badge variant="success">Simulated INR · Double-Entry Ledger</Badge>
            <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
              Modern simulated banking engineered for correctness.
            </h1>
            <p className="max-w-xl text-base text-[var(--muted-foreground)]">
              Send idempotent INR transfers with step-up verification, inspect double-entry ledger
              history, control virtual test-BIN cards, generate PDF statements, and track spending
              budgets in real time.
            </p>
            <div className="flex flex-wrap gap-3">
              {user ? (
                <Link href="/dashboard">
                  <Button size="lg" variant="accent">
                    Go to Dashboard
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
              ) : (
                <>
                  <Link href="/login">
                    <Button size="lg" variant="accent">
                      Sign in to Banking Portal
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                  <Link href="/register">
                    <Button size="lg" variant="outline">
                      Create Customer Profile
                    </Button>
                  </Link>
                </>
              )}
              <Link href="/admin">
                <Button size="lg" variant="ghost">
                  Admin Console
                </Button>
              </Link>
            </div>
          </div>

          <Card className="border-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
                Ledger-First Architecture
              </CardTitle>
              <CardDescription>
                Portfolio & learning platform using simulated funds only.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-xl bg-[var(--muted)] p-4">
                <div className="text-xs uppercase tracking-wider text-[var(--muted-foreground)]">
                  Seeded Demo Savings Balance
                </div>
                <div className="tabular-money mt-1 text-3xl font-bold">
                  {formatPaise('5000000', 'INR')}
                </div>
                <div className="mt-1 text-xs text-[var(--muted-foreground)]">
                  Stored strictly as integer paise (`5000000n`) — formatted only at the UI edge.
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-[var(--border)] p-3">
                  <div className="font-semibold">Aarav Sharma (KYC Approved)</div>
                  <div className="mt-0.5 text-[var(--muted-foreground)]">aarav@novabank.test</div>
                </div>
                <div className="rounded-lg border border-[var(--border)] p-3">
                  <div className="font-semibold">Diya Patel (KYC Approved)</div>
                  <div className="mt-0.5 text-[var(--muted-foreground)]">diya@novabank.test</div>
                </div>
              </div>
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  );
}
