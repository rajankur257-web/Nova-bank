'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  PieChart,
  Plus,
  Send,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatPaise, maskAccountNumber } from '@/lib/money-ui';

export interface AccountItem {
  id: string;
  userId: string | null;
  type: 'savings' | 'current';
  status: 'active' | 'frozen' | 'closed';
  accountNumber: string;
  currency: 'INR';
  balancePaise: string;
  limitedByKyc: boolean;
  createdAt: string;
}

interface AccountsResponse {
  accounts: AccountItem[];
  limits: {
    kycLimited: boolean;
    maxOpenAccounts: number;
    canOpenCurrentAccount: boolean;
    dailyTransferLimitPaise: string;
  };
}

interface TransactionItem {
  id: string;
  journalId: string;
  reference: string;
  description: string;
  transferId: string | null;
  direction: 'debit' | 'credit';
  amountPaise: string;
  currency: 'INR';
  createdAt: string;
}

function AnimatedBalance({ targetPaise }: { targetPaise: bigint }) {
  const [displayPaise, setDisplayPaise] = useState<bigint>(targetPaise);
  const prevRef = useRef<bigint>(0n);

  useEffect(() => {
    const start = prevRef.current;
    const end = targetPaise;
    if (start === end) {
      setDisplayPaise(end);
      return;
    }

    const duration = 650;
    const startTime = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = start + BigInt(Math.round(Number(end - start) * eased));
      setDisplayPaise(current);
      if (progress < 1) {
        frameId = requestAnimationFrame(tick);
      } else {
        setDisplayPaise(end);
        prevRef.current = end;
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [targetPaise]);

  return <>{formatPaise(displayPaise, 'INR')}</>;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [revealBalance, setRevealBalance] = useState(false);
  const [revealNumbers, setRevealNumbers] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [showVaultWelcome, setShowVaultWelcome] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.sessionStorage.getItem('novabank:justLoggedIn') === '1') {
      window.sessionStorage.removeItem('novabank:justLoggedIn');
      setShowVaultWelcome(true);
      const timer = window.setTimeout(() => setShowVaultWelcome(false), 1150);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, []);
  const [openModal, setOpenModal] = useState(false);
  const [newAccountType, setNewAccountType] = useState<'savings' | 'current'>('savings');
  const [openError, setOpenError] = useState<string | null>(null);

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiRequest<AccountsResponse>('/accounts'),
    enabled: Boolean(user),
  });

  const accountsList = accountsQuery.data?.accounts ?? [];
  const selectedAccount = accountsList.find((a) => a.id === selectedAccountId) ?? accountsList[0];

  const recentTxQuery = useQuery({
    queryKey: ['transactions', selectedAccount?.id, 'recent'],
    queryFn: () =>
      apiRequest<{ accountId: string; transactions: TransactionItem[] }>(
        `/accounts/${selectedAccount!.id}/transactions?limit=8`,
      ),
    enabled: Boolean(selectedAccount?.id),
  });

  const openAccountMutation = useMutation({
    mutationFn: (type: 'savings' | 'current') =>
      apiRequest<AccountItem>('/accounts', {
        method: 'POST',
        body: { type },
      }),
    onSuccess: async () => {
      setOpenModal(false);
      setOpenError(null);
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
    },
    onError: (err) => {
      setOpenError(err instanceof Error ? err.message : 'Unable to open account');
    },
  });

  const accounts = accountsQuery.data?.accounts ?? [];
  const totalBalancePaise = accounts.reduce((sum, acc) => sum + BigInt(acc.balancePaise), 0n);
  const limits = accountsQuery.data?.limits;
  const recentTxs = recentTxQuery.data?.transactions ?? [];
  const recentCreditsPaise = recentTxs.reduce(
    (sum, tx) => (tx.direction === 'credit' ? sum + BigInt(tx.amountPaise) : sum),
    0n,
  );
  const recentDebitsPaise = recentTxs.reduce(
    (sum, tx) => (tx.direction === 'debit' ? sum + BigInt(tx.amountPaise) : sum),
    0n,
  );

  return (
    <AppShell title="Dashboard">
      {showVaultWelcome && (
        <div
          aria-hidden="true"
          className="animate-vault-curtain pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md"
        >
          <div className="flex flex-col items-center gap-3 rounded-3xl border border-emerald-400/30 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-950 px-8 py-6 text-center text-white shadow-2xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300 ring-4 ring-emerald-500/20">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">
              Vault Unlocked
            </div>
            <div className="text-lg font-bold tracking-tight">
              Welcome back{user?.fullName ? `, ${user.fullName}` : ''}
            </div>
          </div>
        </div>
      )}

      {limits?.kycLimited && (
        <Alert variant="warning" className="flex flex-wrap items-center justify-between gap-3">
          <span>
            KYC verification is incomplete or pending. Transfers are limited to{' '}
            <strong className="tabular-money">
              {formatPaise(limits.dailyTransferLimitPaise, 'INR')}
            </strong>{' '}
            per day.
          </span>
          <Link href="/settings/security">
            <Button size="sm" variant="outline">
              Complete KYC Verification
            </Button>
          </Link>
        </Alert>
      )}

      {accountsQuery.isError && (
        <Alert variant="destructive" role="alert" className="flex items-center justify-between">
          <span>
            {accountsQuery.error instanceof Error
              ? accountsQuery.error.message
              : 'Failed to load accounts'}
          </span>
          <Button size="sm" variant="outline" onClick={() => void accountsQuery.refetch()}>
            Retry
          </Button>
        </Alert>
      )}

      {/* Top Portfolio Balance + Quick Actions */}
      <div className="animate-fade-up grid gap-4 lg:grid-cols-3">
        <Card className="relative overflow-hidden border-emerald-400/20 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-950 text-white shadow-xl lg:col-span-2">
          <div className="animate-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent" />
          <div className="animate-float-slow pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-emerald-500/20 blur-2xl" />
          <div className="animate-float-slow pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-sky-500/15 blur-2xl" />
          <CardHeader className="relative">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <CardDescription className="text-slate-300">
                    Total Portfolio Balance (INR)
                  </CardDescription>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                    <span className="animate-beacon h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Live
                  </span>
                </div>
                {accountsQuery.isLoading ? (
                  <Skeleton className="mt-2 h-10 w-52 bg-white/15" />
                ) : (
                  <button
                    type="button"
                    data-testid="total-balance"
                    onClick={() => setRevealBalance((prev) => !prev)}
                    className="group mt-1 flex items-center gap-3 rounded-xl text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    aria-label={revealBalance ? 'Hide balance' : 'Click to reveal balance'}
                  >
                    <span className="tabular-money text-3xl font-bold tracking-tight text-white transition-all duration-300 sm:text-4xl">
                      {revealBalance ? (
                        <AnimatedBalance targetPaise={totalBalancePaise} />
                      ) : (
                        '₹ ••••••'
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition-all duration-200 group-hover:scale-105 group-hover:bg-white/20">
                      {revealBalance ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" />
                          Hide
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          Click to view
                        </>
                      )}
                    </span>
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                  onClick={() => setRevealNumbers((prev) => !prev)}
                >
                  {revealNumbers ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  {revealNumbers ? 'Mask numbers' : 'Show numbers'}
                </Button>
                <Button size="sm" variant="accent" onClick={() => setOpenModal(true)}>
                  <Plus className="h-4 w-4" />
                  Open account
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="relative">
            {limits && (
              <div className="flex flex-wrap gap-4 text-xs text-slate-300">
                <span>
                  Daily transfer limit:{' '}
                  <strong className="tabular-money text-white">
                    {formatPaise(limits.dailyTransferLimitPaise, 'INR')}
                  </strong>
                </span>
                <span>
                  Open accounts:{' '}
                  <strong className="text-white">
                    {accounts.filter((a) => a.status !== 'closed').length} /{' '}
                    {limits.maxOpenAccounts}
                  </strong>
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2.5">
            <Link href="/send" className="group">
              <Button variant="accent" className="w-full justify-start whitespace-nowrap">
                <Send className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                Send Money
              </Button>
            </Link>
            <Link href="/cards" className="group">
              <Button variant="outline" className="w-full justify-start">
                <CreditCard className="h-4 w-4 transition-transform duration-200 group-hover:scale-110" />
                Cards
              </Button>
            </Link>
            <Link href="/statements" className="group">
              <Button variant="outline" className="w-full justify-start">
                <FileText className="h-4 w-4 transition-transform duration-200 group-hover:scale-110" />
                Statements
              </Button>
            </Link>
            <Link href="/insights" className="group">
              <Button variant="outline" className="w-full justify-start">
                <PieChart className="h-4 w-4 transition-transform duration-200 group-hover:scale-110" />
                Insights
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Animated Quick Stats Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card
          style={{ animationDelay: '60ms' }}
          role={accounts.length > 1 ? 'button' : undefined}
          tabIndex={accounts.length > 1 ? 0 : undefined}
          onClick={() => {
            if (accounts.length <= 1) return;
            const curIdx = accounts.findIndex((a) => a.id === selectedAccount?.id);
            const next = accounts[(curIdx + 1) % accounts.length];
            if (next) setSelectedAccountId(next.id);
          }}
          onKeyDown={(e) => {
            if (accounts.length <= 1) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              const curIdx = accounts.findIndex((a) => a.id === selectedAccount?.id);
              const next = accounts[(curIdx + 1) % accounts.length];
              if (next) setSelectedAccountId(next.id);
            }
          }}
          className={`animate-fade-up group transition-all duration-300 hover:-translate-y-1 hover:border-[var(--accent)]/40 hover:shadow-md ${
            accounts.length > 1 ? 'cursor-pointer' : ''
          }`}
        >
          <CardContent className="space-y-2 py-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs text-[var(--muted-foreground)]">Active Accounts</div>
                <div className="tabular-money mt-1 text-xl font-bold">
                  {accounts.filter((a) => a.status === 'active').length}
                </div>
              </div>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)] transition-transform duration-200 group-hover:scale-110">
                <Wallet className="h-5 w-5" />
              </div>
            </div>
            {accounts.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {accounts.map((acc) => {
                  const active = selectedAccount?.id === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedAccountId(acc.id);
                      }}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                          : 'bg-[var(--muted)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {acc.type} · {acc.accountNumber.slice(-4)}
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card
          style={{ animationDelay: '120ms' }}
          className="animate-fade-up group transition-all duration-300 hover:-translate-y-1 hover:border-emerald-500/40 hover:shadow-md"
        >
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">Recent Inflow</div>
              <div className="tabular-money mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400">
                {revealBalance ? `+${formatPaise(recentCreditsPaise, 'INR')}` : '+₹ ••••'}
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 transition-transform duration-200 group-hover:scale-110 dark:text-emerald-400">
              <ArrowDownLeft className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card
          style={{ animationDelay: '180ms' }}
          className="animate-fade-up group transition-all duration-300 hover:-translate-y-1 hover:border-[var(--accent)]/40 hover:shadow-md"
        >
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">Recent Outflow</div>
              <div className="tabular-money mt-1 text-xl font-bold">
                {revealBalance ? `-${formatPaise(recentDebitsPaise, 'INR')}` : '-₹ ••••'}
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--muted)] text-[var(--foreground)] transition-transform duration-200 group-hover:scale-110">
              <ArrowUpRight className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card
          style={{ animationDelay: '240ms' }}
          className="animate-fade-up group transition-all duration-300 hover:-translate-y-1 hover:border-[var(--accent)]/40 hover:shadow-md"
        >
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">Account Security</div>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-bold">
                <span>{user?.mfaEnabled ? '2FA Protected' : 'Password + KYC'}</span>
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)] transition-transform duration-200 group-hover:scale-110">
              {user?.mfaEnabled ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <Activity className="h-5 w-5" />
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Accounts Grid */}
      <section aria-label="Accounts" className="space-y-3">
        <h2 className="text-base font-semibold">Your Accounts</h2>
        {accountsQuery.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        ) : accounts.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <p className="text-sm text-[var(--muted-foreground)]">
                You do not have any open bank accounts yet.
              </p>
              <Button onClick={() => setOpenModal(true)}>
                <Plus className="h-4 w-4" />
                Open Savings Account
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {accounts.map((acc, idx) => {
              const isSelected = selectedAccount?.id === acc.id;
              return (
                <Card
                  key={acc.id}
                  data-testid={`account-card-${acc.accountNumber}`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedAccountId(acc.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedAccountId(acc.id);
                    }
                  }}
                  style={{ animationDelay: `${idx * 90}ms` }}
                  className={`animate-fade-up group cursor-pointer transition-all duration-300 hover:-translate-y-1 hover:shadow-lg ${
                    isSelected
                      ? 'border-[var(--accent)] bg-gradient-to-br from-[var(--card)] to-[var(--accent)]/5 ring-2 ring-[var(--accent)]/25'
                      : 'hover:border-[var(--accent)]/50'
                  }`}
                >
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardDescription className="uppercase tracking-wide">
                          {acc.type} Account
                        </CardDescription>
                        <CardTitle className="tabular-money mt-1 text-2xl">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRevealBalance((prev) => !prev);
                            }}
                            className="cursor-pointer text-left transition-opacity hover:opacity-80"
                            aria-label={
                              revealBalance ? 'Hide account balance' : 'Reveal account balance'
                            }
                          >
                            {revealBalance
                              ? formatPaise(acc.balancePaise, acc.currency)
                              : '₹ ••••••'}
                          </button>
                        </CardTitle>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isSelected && <Badge variant="outline">Selected</Badge>}
                        <Badge
                          variant={
                            acc.status === 'active'
                              ? 'success'
                              : acc.status === 'frozen'
                                ? 'destructive'
                                : 'secondary'
                          }
                          className="gap-1.5"
                        >
                          {acc.status === 'active' && (
                            <span className="animate-beacon h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          )}
                          {acc.status}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                    <span className="font-mono">
                      {revealNumbers ? acc.accountNumber : maskAccountNumber(acc.accountNumber)}
                    </span>
                    <Link
                      href={`/transactions?accountId=${acc.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 font-medium text-[var(--foreground)] underline-offset-4 hover:underline"
                    >
                      View ledger
                      <span className="transition-transform duration-200 group-hover:translate-x-1">
                        →
                      </span>
                    </Link>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Activity */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle>Recent Activity</CardTitle>
              <CardDescription>
                {selectedAccount
                  ? `${selectedAccount.type.toUpperCase()} · ${revealNumbers ? selectedAccount.accountNumber : maskAccountNumber(selectedAccount.accountNumber)} · Opened ${new Date(selectedAccount.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}`
                  : 'Open an account to view activity'}
              </CardDescription>
            </div>
            <Link
              href={
                selectedAccount ? `/transactions?accountId=${selectedAccount.id}` : '/transactions'
              }
            >
              <Button variant="outline" size="sm">
                Full history
              </Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent>
          {recentTxQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (recentTxQuery.data?.transactions ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-[var(--muted-foreground)]">
              No transactions recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {(recentTxQuery.data?.transactions ?? []).map((tx, idx) => (
                <li
                  key={tx.id}
                  style={{ animationDelay: `${idx * 55}ms` }}
                  className="animate-fade-up group flex items-center justify-between gap-3 rounded-xl px-3 py-3 text-sm transition-all duration-200 hover:translate-x-1 hover:bg-[var(--muted)]/50"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={
                        tx.direction === 'credit'
                          ? 'rounded-full bg-emerald-500/15 p-2 text-emerald-600 transition-transform duration-200 group-hover:scale-110 dark:text-emerald-400'
                          : 'rounded-full bg-slate-500/15 p-2 text-slate-600 transition-transform duration-200 group-hover:scale-110 dark:text-slate-300'
                      }
                    >
                      {tx.direction === 'credit' ? (
                        <ArrowDownLeft className="h-4 w-4" />
                      ) : (
                        <ArrowUpRight className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <div className="font-medium">{tx.description}</div>
                      <div className="text-xs text-[var(--muted-foreground)]">
                        {new Date(tx.createdAt).toLocaleString('en-IN')} · {tx.reference}
                      </div>
                    </div>
                  </div>
                  <div
                    className={`tabular-money font-semibold ${
                      tx.direction === 'credit'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[var(--foreground)]'
                    }`}
                  >
                    {tx.direction === 'credit' ? '+' : '-'}
                    {formatPaise(tx.amountPaise, tx.currency)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={openModal}
        onClose={() => {
          setOpenModal(false);
          setOpenError(null);
        }}
        title="Open New Bank Account"
        description="Accounts start with ₹0.00 simulated balance and Luhn check-digit numbering."
      >
        <div className="space-y-4">
          {openError && (
            <Alert variant="destructive" role="alert">
              {openError}
            </Alert>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="new-account-type">Account type</Label>
            <Select
              id="new-account-type"
              value={newAccountType}
              onChange={(e) => setNewAccountType(e.target.value as 'savings' | 'current')}
            >
              <option value="savings">Savings Account</option>
              <option value="current">Current Account (KYC approved required)</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpenModal(false)}>
              Cancel
            </Button>
            <Button
              disabled={openAccountMutation.isPending}
              onClick={() => openAccountMutation.mutate(newAccountType)}
            >
              {openAccountMutation.isPending ? 'Opening...' : 'Open account'}
            </Button>
          </div>
        </div>
      </Dialog>
    </AppShell>
  );
}
