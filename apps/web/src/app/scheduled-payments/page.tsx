'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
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
import { formatPaise, maskAccountNumber, rupeesInputToPaise } from '@/lib/money-ui';

interface AccountItem {
  id: string;
  type: string;
  accountNumber: string;
}

interface PayeeItem {
  id: string;
  name: string;
  accountNumber: string;
  destinationAccountId: string | null;
}

interface ScheduledPaymentItem {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amountPaise: string;
  currency: 'INR';
  frequency: 'once' | 'daily' | 'weekly' | 'monthly';
  status: string;
  nextRunAt: string;
  failureCount: number;
}

export default function ScheduledPaymentsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [fromAccountId, setFromAccountId] = useState('');
  const [payeeId, setPayeeId] = useState('');
  const [amountRupees, setAmountRupees] = useState('500');
  const [frequency, setFrequency] = useState<'once' | 'daily' | 'weekly' | 'monthly'>('monthly');
  const [nextRunDate, setNextRunDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [error, setError] = useState<string | null>(null);

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiRequest<{ accounts: AccountItem[] }>('/accounts'),
    enabled: Boolean(user),
  });

  const payeesQuery = useQuery({
    queryKey: ['payees'],
    queryFn: () => apiRequest<{ items: PayeeItem[] }>('/payees'),
    enabled: Boolean(user),
  });

  const schedulesQuery = useQuery({
    queryKey: ['scheduled-payments'],
    queryFn: () => apiRequest<{ items: ScheduledPaymentItem[] }>('/scheduled-payments'),
    enabled: Boolean(user),
  });

  const accounts = accountsQuery.data?.accounts ?? [];
  const internalPayees = (payeesQuery.data?.items ?? []).filter((p) =>
    Boolean(p.destinationAccountId),
  );

  useEffect(() => {
    if (!fromAccountId && accounts[0]) setFromAccountId(accounts[0].id);
  }, [accounts, fromAccountId]);

  useEffect(() => {
    if (!payeeId && internalPayees[0]) setPayeeId(internalPayees[0].id);
  }, [internalPayees, payeeId]);

  const createMutation = useMutation({
    mutationFn: () => {
      const amountPaise = rupeesInputToPaise(amountRupees);
      const target = internalPayees.find((p) => p.id === payeeId);
      if (!amountPaise) throw new Error('Enter a valid positive amount in INR.');
      if (!target?.destinationAccountId) throw new Error('Select a recipient payee first.');
      return apiRequest<ScheduledPaymentItem>('/scheduled-payments', {
        method: 'POST',
        body: {
          fromAccountId,
          toAccountId: target.destinationAccountId,
          amountPaise: amountPaise.toString(),
          currency: 'INR',
          frequency,
          nextRunAt: new Date(nextRunDate).toISOString(),
        },
      });
    },
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['scheduled-payments'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to schedule payment'),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/scheduled-payments/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['scheduled-payments'] });
    },
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    createMutation.mutate();
  }

  return (
    <AppShell title="Scheduled & Recurring Payments">
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="h-5 w-5 text-[var(--accent)]" />
              New Schedule
            </CardTitle>
            <CardDescription>
              Executed via BullMQ using deterministic idempotency keys per scheduled date.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-4">
              {error && (
                <Alert variant="destructive" role="alert">
                  {error}
                </Alert>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="sched-from">From Account</Label>
                <Select
                  id="sched-from"
                  value={fromAccountId}
                  onChange={(e) => setFromAccountId(e.target.value)}
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.type.toUpperCase()} {maskAccountNumber(acc.accountNumber)}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sched-payee">Recipient Payee</Label>
                <Select
                  id="sched-payee"
                  value={payeeId}
                  onChange={(e) => setPayeeId(e.target.value)}
                >
                  {internalPayees.length === 0 ? (
                    <option value="">Add a NovaBank payee first</option>
                  ) : (
                    internalPayees.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.accountNumber})
                      </option>
                    ))
                  )}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sched-amount">Amount (INR)</Label>
                <Input
                  id="sched-amount"
                  inputMode="decimal"
                  value={amountRupees}
                  onChange={(e) => setAmountRupees(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sched-frequency">Frequency</Label>
                <Select
                  id="sched-frequency"
                  value={frequency}
                  onChange={(e) =>
                    setFrequency(e.target.value as 'once' | 'daily' | 'weekly' | 'monthly')
                  }
                >
                  <option value="once">One-time</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sched-next-run">Next Run Date & Time</Label>
                <Input
                  id="sched-next-run"
                  type="datetime-local"
                  value={nextRunDate}
                  onChange={(e) => setNextRunDate(e.target.value)}
                />
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={createMutation.isPending || internalPayees.length === 0}
              >
                {createMutation.isPending ? 'Scheduling...' : 'Create Schedule'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Active & Past Schedules</CardTitle>
            <CardDescription>Automatic retries use exponential backoff on failure.</CardDescription>
          </CardHeader>
          <CardContent>
            {schedulesQuery.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : (schedulesQuery.data?.items ?? []).length === 0 ? (
              <p className="py-8 text-center text-sm text-[var(--muted-foreground)]">
                No scheduled payments created yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {(schedulesQuery.data?.items ?? []).map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="tabular-money font-semibold">
                          {formatPaise(item.amountPaise, item.currency)}
                        </span>
                        <Badge variant="outline">{item.frequency}</Badge>
                        <Badge
                          variant={
                            item.status === 'active'
                              ? 'success'
                              : item.status === 'paused'
                                ? 'destructive'
                                : 'secondary'
                          }
                        >
                          {item.status}
                        </Badge>
                      </div>
                      <div className="text-xs text-[var(--muted-foreground)]">
                        Next run: {new Date(item.nextRunAt).toLocaleString('en-IN')} · Failures:{' '}
                        {item.failureCount}
                      </div>
                    </div>
                    {item.status !== 'cancelled' && item.status !== 'completed' && (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Cancel schedule"
                        onClick={() => cancelMutation.mutate(item.id)}
                      >
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
