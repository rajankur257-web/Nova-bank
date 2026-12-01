'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Landmark, Plus, SlidersHorizontal, Wifi } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import {
  formatPaise,
  maskAccountNumber,
  paiseStringToRupeeInput,
  rupeesInputToPaise,
} from '@/lib/money-ui';

interface AccountItem {
  id: string;
  type: string;
  accountNumber: string;
}

interface VirtualCardItem {
  id: string;
  accountId: string;
  cardToken: string;
  last4: string;
  status: 'active' | 'frozen' | 'cancelled';
  dailyLimitPaise: string;
  perTxLimitPaise: string;
  createdAt: string;
}

export default function CardsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [issueAccountId, setIssueAccountId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editingCard, setEditingCard] = useState<VirtualCardItem | null>(null);
  const [dailyLimitRupees, setDailyLimitRupees] = useState('5000');
  const [perTxLimitRupees, setPerTxLimitRupees] = useState('1000');

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiRequest<{ accounts: AccountItem[] }>('/accounts'),
    enabled: Boolean(user),
  });

  const cardsQuery = useQuery({
    queryKey: ['cards'],
    queryFn: () => apiRequest<{ items: VirtualCardItem[] }>('/cards'),
    enabled: Boolean(user),
  });

  const accounts = accountsQuery.data?.accounts ?? [];
  useEffect(() => {
    if (!issueAccountId && accounts[0]) {
      setIssueAccountId(accounts[0].id);
    }
  }, [accounts, issueAccountId]);

  const issueCardMutation = useMutation({
    mutationFn: () =>
      apiRequest<VirtualCardItem>('/cards', {
        method: 'POST',
        body: { accountId: issueAccountId },
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['cards'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to issue card'),
  });

  const toggleFreezeMutation = useMutation({
    mutationFn: ({ id, nextFrozen }: { id: string; nextFrozen: boolean }) =>
      apiRequest<VirtualCardItem>(`/cards/${id}/${nextFrozen ? 'freeze' : 'unfreeze'}`, {
        method: 'POST',
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['cards'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to update card status'),
  });

  const updateLimitsMutation = useMutation({
    mutationFn: async () => {
      if (!editingCard) return;
      const dailyPaise = rupeesInputToPaise(dailyLimitRupees);
      const perTxPaise = rupeesInputToPaise(perTxLimitRupees);
      if (!dailyPaise || !perTxPaise) {
        throw new Error('Enter valid positive INR limits.');
      }
      return apiRequest<VirtualCardItem>(`/cards/${editingCard.id}/limits`, {
        method: 'PATCH',
        body: {
          dailyLimitPaise: dailyPaise.toString(),
          perTxLimitPaise: perTxPaise.toString(),
        },
      });
    },
    onSuccess: async () => {
      setEditingCard(null);
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['cards'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to update limits'),
  });

  function handleSaveLimits(e: FormEvent) {
    e.preventDefault();
    updateLimitsMutation.mutate();
  }

  return (
    <AppShell title="Virtual Cards">
      {error && (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Issue Virtual Debit Card</CardTitle>
          <CardDescription>
            Instantly issue virtual debit cards linked to your account with real-time freeze
            controls and custom spend limits.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1 space-y-1.5">
            <Label htmlFor="card-account">Linked Account</Label>
            <Select
              id="card-account"
              value={issueAccountId}
              onChange={(e) => setIssueAccountId(e.target.value)}
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.type.toUpperCase()} {maskAccountNumber(acc.accountNumber)}
                </option>
              ))}
            </Select>
          </div>
          <Button
            variant="accent"
            disabled={!issueAccountId || issueCardMutation.isPending}
            onClick={() => issueCardMutation.mutate()}
          >
            <Plus className="h-4 w-4" />
            {issueCardMutation.isPending ? 'Issuing...' : 'Issue Virtual Card'}
          </Button>
        </CardContent>
      </Card>

      {cardsQuery.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (cardsQuery.data?.items ?? []).length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-[var(--muted-foreground)]">
            No virtual cards issued yet. Issue one above to control freeze state and spend limits.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {(cardsQuery.data?.items ?? []).map((card) => {
            const frozen = card.status === 'frozen';
            return (
              <Card
                key={card.id}
                data-testid={`card-tile-${card.last4}`}
                className="overflow-hidden"
              >
                <div
                  className={
                    frozen
                      ? 'relative overflow-hidden bg-gradient-to-br from-slate-700 via-slate-800 to-slate-900 p-5 text-white opacity-90'
                      : 'relative overflow-hidden bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-950 p-5 text-white'
                  }
                >
                  <div className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-emerald-400/15 blur-2xl" />
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Landmark className="h-4 w-4 text-emerald-400" />
                      <span className="text-xs font-semibold tracking-wide">NovaBank Virtual</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={frozen ? 'destructive' : 'success'}>{card.status}</Badge>
                      <Wifi className="h-4 w-4 rotate-90 text-slate-300" />
                    </div>
                  </div>

                  <div className="my-4 flex items-center gap-2.5">
                    <div className="h-6 w-9 rounded border border-amber-200/40 bg-gradient-to-br from-amber-200/80 via-amber-300/60 to-amber-500/70" />
                    <span className="font-mono text-[11px] text-slate-400">
                      {card.cardToken.slice(0, 14)}
                    </span>
                  </div>

                  <div className="font-mono text-lg tracking-[0.2em] text-slate-100">
                    •••• &nbsp;•••• &nbsp;•••• &nbsp;{card.last4}
                  </div>
                </div>

                <CardContent className="space-y-4 pt-4">
                  <div className="grid grid-cols-2 gap-3 rounded-lg bg-[var(--muted)] p-3 text-xs">
                    <div>
                      <div className="text-[var(--muted-foreground)]">Daily Limit</div>
                      <div className="tabular-money font-semibold">
                        {formatPaise(card.dailyLimitPaise, 'INR')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--muted-foreground)]">Per-Tx Limit</div>
                      <div className="tabular-money font-semibold">
                        {formatPaise(card.perTxLimitPaise, 'INR')}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
                    <div className="flex items-center gap-2.5">
                      <Switch
                        id={`freeze-${card.id}`}
                        aria-label={`Freeze card ending ${card.last4}`}
                        checked={frozen}
                        disabled={card.status === 'cancelled' || toggleFreezeMutation.isPending}
                        onCheckedChange={(nextFrozen) =>
                          toggleFreezeMutation.mutate({ id: card.id, nextFrozen })
                        }
                      />
                      <Label htmlFor={`freeze-${card.id}`}>
                        {frozen ? 'Card frozen' : 'Freeze card'}
                      </Label>
                    </div>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingCard(card);
                        setDailyLimitRupees(paiseStringToRupeeInput(card.dailyLimitPaise));
                        setPerTxLimitRupees(paiseStringToRupeeInput(card.perTxLimitPaise));
                      }}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Edit Limits
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(editingCard)}
        onClose={() => setEditingCard(null)}
        title={`Update Card Limits (•••• ${editingCard?.last4 ?? ''})`}
        description="Limits are converted directly to integer paise."
      >
        <form onSubmit={handleSaveLimits} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="card-daily-limit">Daily Limit (INR)</Label>
            <Input
              id="card-daily-limit"
              inputMode="decimal"
              value={dailyLimitRupees}
              onChange={(e) => setDailyLimitRupees(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-pertx-limit">Per-Transaction Limit (INR)</Label>
            <Input
              id="card-pertx-limit"
              inputMode="decimal"
              value={perTxLimitRupees}
              onChange={(e) => setPerTxLimitRupees(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditingCard(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={updateLimitsMutation.isPending}>
              {updateLimitsMutation.isPending ? 'Saving...' : 'Update Limits'}
            </Button>
          </div>
        </form>
      </Dialog>
    </AppShell>
  );
}
