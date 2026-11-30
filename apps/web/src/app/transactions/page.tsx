'use client';

import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

  return (
    <AppShell title="Transaction History">
      <Card>
        <CardHeader>
          <CardTitle>Filter Ledger Entries</CardTitle>
          <CardDescription>
            Immutable double-entry ledger records for your owned accounts.
          </CardDescription>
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
          ) : (txQuery.data?.transactions ?? []).length === 0 ? (
            <p className="py-10 text-center text-sm text-[var(--muted-foreground)]">
              No matching ledger entries found for this filter.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted-foreground)]">
                  <tr>
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 pr-4">Description</th>
                    <th className="py-2 pr-4">Reference</th>
                    <th className="py-2 pr-4">Type</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {(txQuery.data?.transactions ?? []).map((tx) => (
                    <tr key={tx.id}>
                      <td className="whitespace-nowrap py-3 pr-4 text-xs text-[var(--muted-foreground)]">
                        {new Date(tx.createdAt).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 pr-4 font-medium">{tx.description}</td>
                      <td className="py-3 pr-4 font-mono text-xs text-[var(--muted-foreground)]">
                        {tx.reference}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant={tx.direction === 'credit' ? 'success' : 'secondary'}>
                          {tx.direction}
                        </Badge>
                      </td>
                      <td
                        className={`tabular-money whitespace-nowrap py-3 text-right font-semibold ${
                          tx.direction === 'credit' ? 'text-emerald-600 dark:text-emerald-400' : ''
                        }`}
                      >
                        {tx.direction === 'credit' ? '+' : '-'}
                        {formatPaise(tx.amountPaise, tx.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
