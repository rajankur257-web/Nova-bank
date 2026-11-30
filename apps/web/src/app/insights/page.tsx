'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, PieChart, Tags, Target, TrendingUp } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatPaise, rupeesInputToPaise } from '@/lib/money-ui';

const CATEGORIES = [
  'housing',
  'food',
  'utilities',
  'transport',
  'shopping',
  'transfers',
  'other',
] as const;

interface SpendingInsightsResponse {
  from: string;
  to: string;
  currency: 'INR';
  totalSpentPaise: string;
  totalIncomePaise: string;
  categories: Array<{ category: string; spentPaise: string }>;
  dailySeries: Array<{ date: string; spentPaise: string; incomePaise: string }>;
}

interface BudgetItem {
  id: string;
  category: string;
  monthlyLimitPaise: string;
  spentPaise: string;
  alertThresholdPct: number;
  utilizationPct: number;
  alertTriggered: boolean;
}

interface ForecastResponse {
  days: number;
  currency: 'INR';
  currentBalancePaise: string;
  projectedOutflowPaise: string;
  projectedEndBalancePaise: string;
  shortfallRisk: boolean;
  upcomingPayments: Array<{
    scheduleId: string;
    toAccountNumber: string;
    frequency: string;
    amountPaise: string;
    scheduledDate: string;
  }>;
}

interface CategorizedTransactionItem {
  entryId: string;
  journalId: string;
  reference: string;
  description: string;
  direction: 'debit' | 'credit';
  amountPaise: string;
  currency: string;
  autoCategory: string;
  category: string;
  isOverridden: boolean;
  createdAt: string;
}

export default function InsightsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [fromDate, setFromDate] = useState(() => {
    const now = new Date();
    return `${now.toISOString().slice(0, 7)}-01`;
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [budgetCategory, setBudgetCategory] = useState<(typeof CATEGORIES)[number]>('transfers');
  const [budgetRupees, setBudgetRupees] = useState('15000');
  const [thresholdPct, setThresholdPct] = useState('80');
  const [budgetError, setBudgetError] = useState<string | null>(null);

  const insightsQuery = useQuery({
    queryKey: ['insights', fromDate, toDate],
    queryFn: () => {
      const fromIso = new Date(`${fromDate}T00:00:00.000Z`).toISOString();
      const toIso = new Date(`${toDate}T23:59:59.999Z`).toISOString();
      return apiRequest<SpendingInsightsResponse>(
        `/insights/spending?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`,
      );
    },
    enabled: Boolean(user),
  });

  const budgetsQuery = useQuery({
    queryKey: ['budgets'],
    queryFn: () => apiRequest<{ items: BudgetItem[] }>('/budgets'),
    enabled: Boolean(user),
  });

  const forecastQuery = useQuery({
    queryKey: ['insights-forecast'],
    queryFn: () => apiRequest<ForecastResponse>('/insights/forecast?days=30'),
    enabled: Boolean(user),
  });

  const transactionsQuery = useQuery({
    queryKey: ['insights-transactions', fromDate, toDate],
    queryFn: () => {
      const fromIso = new Date(`${fromDate}T00:00:00.000Z`).toISOString();
      const toIso = new Date(`${toDate}T23:59:59.999Z`).toISOString();
      return apiRequest<{ items: CategorizedTransactionItem[] }>(
        `/insights/transactions?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&limit=15`,
      );
    },
    enabled: Boolean(user),
  });

  const overrideCategoryMutation = useMutation({
    mutationFn: ({ journalId, category }: { journalId: string; category: string }) =>
      apiRequest(`/insights/transactions/${journalId}/category`, {
        method: 'PUT',
        body: { category },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['insights'] }),
        queryClient.invalidateQueries({ queryKey: ['insights-transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['budgets'] }),
      ]);
    },
  });

  const upsertBudgetMutation = useMutation({
    mutationFn: () => {
      const limitPaise = rupeesInputToPaise(budgetRupees);
      if (!limitPaise) throw new Error('Enter a positive INR budget amount.');
      return apiRequest('/budgets', {
        method: 'PUT',
        body: {
          category: budgetCategory,
          monthlyLimitPaise: limitPaise.toString(),
          alertThresholdPct: Number(thresholdPct) || 80,
        },
      });
    },
    onSuccess: async () => {
      setBudgetError(null);
      await queryClient.invalidateQueries({ queryKey: ['budgets'] });
    },
    onError: (err) => setBudgetError(err instanceof Error ? err.message : 'Unable to save budget'),
  });

  const categories = insightsQuery.data?.categories ?? [];
  const maxCategoryPaise = categories.reduce(
    (max, item) => (BigInt(item.spentPaise) > max ? BigInt(item.spentPaise) : max),
    1n,
  );

  const dailySeries = insightsQuery.data?.dailySeries ?? [];
  const maxDailyPaise = dailySeries.reduce((max, row) => {
    const spent = BigInt(row.spentPaise);
    const income = BigInt(row.incomePaise);
    const peak = spent > income ? spent : income;
    return peak > max ? peak : max;
  }, 1n);

  function handleBudgetSubmit(e: FormEvent) {
    e.preventDefault();
    setBudgetError(null);
    upsertBudgetMutation.mutate();
  }

  return (
    <AppShell title="Spending Insights & Budgets">
      {/* Filter + KPI Row */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>
              Total Outflow ({fromDate} to {toDate})
            </CardDescription>
            {insightsQuery.isLoading ? (
              <Skeleton className="h-9 w-40" />
            ) : (
              <CardTitle className="tabular-money text-2xl">
                {formatPaise(insightsQuery.data?.totalSpentPaise ?? '0', 'INR')}
              </CardTitle>
            )}
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>
              Total Inflow ({fromDate} to {toDate})
            </CardDescription>
            {insightsQuery.isLoading ? (
              <Skeleton className="h-9 w-40" />
            ) : (
              <CardTitle className="tabular-money text-2xl text-emerald-600 dark:text-emerald-400">
                {formatPaise(insightsQuery.data?.totalIncomePaise ?? '0', 'INR')}
              </CardTitle>
            )}
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Period Filter</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="ins-from" className="text-xs">
                From
              </Label>
              <Input
                id="ins-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ins-to" className="text-xs">
                To
              </Label>
              <Input
                id="ins-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PieChart className="h-5 w-5 text-[var(--accent)]" />
              Category Spend Breakdown
            </CardTitle>
            <CardDescription>Derived from debit ledger entries in integer paise.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {insightsQuery.isLoading ? (
              <Skeleton className="h-48 w-full" />
            ) : (
              categories.map((cat) => {
                const amount = BigInt(cat.spentPaise);
                const widthPct =
                  maxCategoryPaise > 0n ? Number((amount * 100n) / maxCategoryPaise) : 0;
                return (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex justify-between text-xs font-medium">
                      <span className="capitalize">{cat.category}</span>
                      <span className="tabular-money">{formatPaise(amount, 'INR')}</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--muted)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all"
                        style={{ width: `${Math.max(widthPct, amount > 0n ? 4 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Daily Cash-Flow Chart</CardTitle>
            <CardDescription>Green = Inflow · Slate = Outflow</CardDescription>
          </CardHeader>
          <CardContent>
            {insightsQuery.isLoading ? (
              <Skeleton className="h-48 w-full" />
            ) : dailySeries.length === 0 ? (
              <p className="py-12 text-center text-sm text-[var(--muted-foreground)]">
                No ledger activity recorded inside this date range.
              </p>
            ) : (
              <svg
                role="img"
                aria-label="Daily inflow and outflow bar chart"
                viewBox={`0 0 ${Math.max(dailySeries.length * 48, 240)} 160`}
                className="h-48 w-full"
              >
                {dailySeries.map((day, idx) => {
                  const x = idx * 48 + 10;
                  const incomeH = Number((BigInt(day.incomePaise) * 110n) / maxDailyPaise);
                  const spentH = Number((BigInt(day.spentPaise) * 110n) / maxDailyPaise);
                  return (
                    <g key={day.date}>
                      <rect
                        x={x}
                        y={125 - incomeH}
                        width={12}
                        height={Math.max(incomeH, 2)}
                        rx={3}
                        fill="#10b981"
                      />
                      <rect
                        x={x + 15}
                        y={125 - spentH}
                        width={12}
                        height={Math.max(spentH, 2)}
                        rx={3}
                        fill="#64748b"
                      />
                      <text
                        x={x + 13}
                        y={145}
                        textAnchor="middle"
                        fontSize="8"
                        fill="currentColor"
                        opacity="0.7"
                      >
                        {day.date.slice(5)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Budgets */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Target className="h-5 w-5 text-[var(--accent)]" />
              Set Monthly Budget
            </CardTitle>
            <CardDescription>Track monthly limits per spending category.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleBudgetSubmit} className="space-y-4">
              {budgetError && (
                <Alert variant="destructive" role="alert">
                  {budgetError}
                </Alert>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="budget-category">Category</Label>
                <Select
                  id="budget-category"
                  value={budgetCategory}
                  onChange={(e) => setBudgetCategory(e.target.value as (typeof CATEGORIES)[number])}
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat.charAt(0).toUpperCase() + cat.slice(1)}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="budget-limit">Monthly Limit (INR)</Label>
                <Input
                  id="budget-limit"
                  inputMode="decimal"
                  value={budgetRupees}
                  onChange={(e) => setBudgetRupees(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="budget-threshold">Alert Threshold (%)</Label>
                <Input
                  id="budget-threshold"
                  type="number"
                  min={10}
                  max={100}
                  value={thresholdPct}
                  onChange={(e) => setThresholdPct(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={upsertBudgetMutation.isPending}>
                {upsertBudgetMutation.isPending ? 'Saving...' : 'Save Budget'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Active Category Budgets</CardTitle>
            <CardDescription>Current month utilization against configured limits.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {budgetsQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (budgetsQuery.data?.items ?? []).length === 0 ? (
              <p className="py-8 text-center text-sm text-[var(--muted-foreground)]">
                No category budgets configured yet. Set a monthly limit on the left.
              </p>
            ) : (
              (budgetsQuery.data?.items ?? []).map((b) => (
                <div
                  key={b.id}
                  className="space-y-1.5 rounded-xl border border-[var(--border)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold capitalize">
                      <span>{b.category}</span>
                      {b.alertTriggered ? (
                        <Badge variant="warning">Threshold reached ({b.utilizationPct}%)</Badge>
                      ) : (
                        <Badge variant="success">{b.utilizationPct}% used</Badge>
                      )}
                    </div>
                    <span className="tabular-money text-sm">
                      {formatPaise(b.spentPaise, 'INR')} / {formatPaise(b.monthlyLimitPaise, 'INR')}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--muted)]">
                    <div
                      className={`h-full rounded-full ${
                        b.alertTriggered ? 'bg-amber-500' : 'bg-[var(--accent)]'
                      }`}
                      style={{ width: `${Math.min(b.utilizationPct, 100)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* 30-Day Cash-Flow Forecast & Categorized Transactions */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-[var(--accent)]" />
              30-Day Cash-Flow Forecast
            </CardTitle>
            <CardDescription>
              Projected balance based on active recurring scheduled payments.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {forecastQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : !forecastQuery.data ? (
              <p className="text-sm text-[var(--muted-foreground)]">Forecast unavailable.</p>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-[var(--border)] p-3">
                    <p className="text-xs text-[var(--muted-foreground)]">Current Balance</p>
                    <p className="tabular-money mt-1 text-base font-bold">
                      {formatPaise(forecastQuery.data.currentBalancePaise, 'INR')}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--border)] p-3">
                    <p className="text-xs text-[var(--muted-foreground)]">Recurring Outflows</p>
                    <p className="tabular-money mt-1 text-base font-bold text-amber-600 dark:text-amber-400">
                      -{formatPaise(forecastQuery.data.projectedOutflowPaise, 'INR')}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--border)] p-3">
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs text-[var(--muted-foreground)]">Projected End</p>
                      {forecastQuery.data.shortfallRisk && (
                        <Badge variant="destructive">Shortfall</Badge>
                      )}
                    </div>
                    <p className="tabular-money mt-1 text-base font-bold">
                      {formatPaise(forecastQuery.data.projectedEndBalancePaise, 'INR')}
                    </p>
                  </div>
                </div>

                {forecastQuery.data.upcomingPayments.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[var(--muted-foreground)]">
                    No active recurring payments scheduled in the next 30 days.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[var(--muted-foreground)]">
                      Upcoming Recurring Payments ({forecastQuery.data.upcomingPayments.length})
                    </p>
                    <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                      {forecastQuery.data.upcomingPayments.map((p, idx) => (
                        <div
                          key={`${p.scheduleId}-${idx}`}
                          className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
                        >
                          <div className="flex items-center gap-2">
                            <CalendarClock className="h-4 w-4 text-[var(--muted-foreground)]" />
                            <div>
                              <p className="font-medium capitalize">
                                {p.frequency} → {p.toAccountNumber}
                              </p>
                              <p className="text-xs text-[var(--muted-foreground)]">
                                {new Date(p.scheduledDate).toLocaleDateString()}
                              </p>
                            </div>
                          </div>
                          <span className="tabular-money font-semibold">
                            {formatPaise(p.amountPaise, 'INR')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Tags className="h-5 w-5 text-[var(--accent)]" />
              Transaction Categorization
            </CardTitle>
            <CardDescription>
              Rule-based categories with instant user overrides (ledger stays immutable).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {transactionsQuery.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : (transactionsQuery.data?.items ?? []).length === 0 ? (
              <p className="py-8 text-center text-sm text-[var(--muted-foreground)]">
                No transactions in the selected date range.
              </p>
            ) : (
              <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                {(transactionsQuery.data?.items ?? []).map((tx) => (
                  <div
                    key={tx.entryId}
                    className="flex flex-col gap-2 rounded-xl border border-[var(--border)] p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-medium">{tx.description}</p>
                        {tx.isOverridden && <Badge variant="secondary">Overridden</Badge>}
                      </div>
                      <p className="text-xs text-[var(--muted-foreground)]">
                        {new Date(tx.createdAt).toLocaleDateString()} ·{' '}
                        <span className="tabular-money font-semibold">
                          {tx.direction === 'debit' ? '-' : '+'}
                          {formatPaise(tx.amountPaise, 'INR')}
                        </span>
                      </p>
                    </div>
                    {tx.direction === 'debit' && (
                      <div className="w-full shrink-0 sm:w-36">
                        <Select
                          aria-label={`Category for ${tx.description}`}
                          value={tx.category}
                          disabled={overrideCategoryMutation.isPending}
                          onChange={(e) =>
                            overrideCategoryMutation.mutate({
                              journalId: tx.journalId,
                              category: e.target.value,
                            })
                          }
                        >
                          {CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat.charAt(0).toUpperCase() + cat.slice(1)}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
