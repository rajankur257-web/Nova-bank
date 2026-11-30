'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PieChart, Target } from 'lucide-react';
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
    </AppShell>
  );
}
