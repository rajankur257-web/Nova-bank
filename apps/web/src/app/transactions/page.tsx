'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatPaise, maskAccountNumber } from '@/lib/money-ui';

interface AccountItem {
  id: string;
  type: string;
  accountNumber: string;
}

interface TransactionItem {
  id: string;
  reference: string;
  description: string;
  direction: 'debit' | 'credit';
  amountPaise: string;
  currency: 'INR';
  createdAt: string;
}

function TransactionsContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialAccountId = searchParams.get('accountId') ?? '';

  const [accountId, setAccountId] = useState(initialAccountId);
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<'all' | 'credit' | 'debit'>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiRequest<{ accounts: AccountItem[] }>('/accounts'),
    enabled: Boolean(user),
  });

  const accounts = accountsQuery.data?.accounts ?? [];
  useEffect(() => {
    if (!accountId && accounts[0]) {
      setAccountId(accounts[0].id);
    }
  }, [accounts, accountId]);

  const txQuery = useQuery({
    queryKey: ['transactions', accountId, search, direction, fromDate, toDate],
    queryFn: () => {
      const params = new URLSearchParams({ limit: '50' });
      if (search.trim()) params.set('search', search.trim());
      if (direction !== 'all') params.set('direction', direction);
      if (fromDate) params.set('from', new Date(`${fromDate}T00:00:00.000Z`).toISOString());
      if (toDate) params.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());
      return apiRequest<{ accountId: string; transactions: TransactionItem[] }>(
        `/accounts/${accountId}/transactions?${params.toString()}`,
      );
    },
    enabled: Boolean(accountId),
  });

  const transactions = txQuery.data?.transactions ?? [];
  const totalCreditsPaise = transactions.reduce(
    (sum, tx) => (tx.direction === 'credit' ? sum + BigInt(tx.amountPaise) : sum),
    0n,
  );
  const totalDebitsPaise = transactions.reduce(
    (sum, tx) => (tx.direction === 'debit' ? sum + BigInt(tx.amountPaise) : sum),
    0n,
  );

  return (
    <AppShell title="Transactions">
      {/* Summary KPIs */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="hover:-translate-y-0.5 hover:shadow-md">
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">Credits</div>
              <div className="tabular-money mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400">
                +{formatPaise(totalCreditsPaise, 'INR')}
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <ArrowDownLeft className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:shadow-md">
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">Debits</div>
              <div className="tabular-money mt-1 text-xl font-bold">
                -{formatPaise(totalDebitsPaise, 'INR')}
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--muted)] text-[var(--foreground)]">
              <ArrowUpRight className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:shadow-md">
          <CardContent className="flex items-center justify-between py-4">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">Entries</div>
              <div className="tabular-money mt-1 text-xl font-bold">{transactions.length}</div>
            </div>
            <Badge variant="outline">INR</Badge>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Filters</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5">
            <Label htmlFor="tx-account">Account</Label>
            <Select
              id="tx-account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.type.toUpperCase()} {maskAccountNumber(acc.accountNumber)}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tx-search">Search description or ref</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[var(--muted-foreground)]" />
              <Input
                id="tx-search"
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rent, seed..."
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tx-direction">Direction</Label>
            <Select
              id="tx-direction"
              value={direction}
              onChange={(e) => setDirection(e.target.value as 'all' | 'credit' | 'debit')}
            >
              <option value="all">All entries</option>
              <option value="credit">Credits (+)</option>
              <option value="debit">Debits (-)</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tx-from">From Date</Label>
            <Input
              id="tx-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tx-to">To Date</Label>
            <Input
              id="tx-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {txQuery.isError && (
        <Alert variant="destructive" role="alert">
          {txQuery.error instanceof Error ? txQuery.error.message : 'Unable to load transactions'}
        </Alert>
      )}

      <Card>
        <CardContent className="pt-5">
          {txQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : transactions.length === 0 ? (
            <p className="py-12 text-center text-sm text-[var(--muted-foreground)]">
              No matching transactions found.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {transactions.map((tx) => (
                <li
                  key={tx.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-3.5 transition-colors hover:bg-[var(--muted)]/50"
                >
                  <div className="flex items-center gap-3.5">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                        tx.direction === 'credit'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-[var(--muted)] text-[var(--foreground)]'
                      }`}
                    >
                      {tx.direction === 'credit' ? (
                        <ArrowDownLeft className="h-4 w-4" />
                      ) : (
                        <ArrowUpRight className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{tx.description}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--muted-foreground)]">
                        <span>{new Date(tx.createdAt).toLocaleString('en-IN')}</span>
                        <span>·</span>
                        <span className="font-mono">{tx.reference}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant={tx.direction === 'credit' ? 'success' : 'secondary'}>
                      {tx.direction}
                    </Badge>
                    <span
                      className={`tabular-money text-sm font-bold ${
                        tx.direction === 'credit' ? 'text-emerald-600 dark:text-emerald-400' : ''
                      }`}
                    >
                      {tx.direction === 'credit' ? '+' : '-'}
                      {formatPaise(tx.amountPaise, tx.currency)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense
      fallback={
        <AppShell title="Transaction History">
          <Skeleton className="h-64 w-full" />
        </AppShell>
      }
    >
      <TransactionsContent />
    </Suspense>
  );
}
