'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Plus, ShieldCheck, SlidersHorizontal, UserCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app-shell';
import { VirtualCard3D } from '@/components/virtual-card-3d';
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

  const cards = cardsQuery.data?.items ?? [];
  const activeCardsCount = cards.filter((c) => c.status === 'active').length;

  return (
    <AppShell title="Virtual Cards">
      {error && (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      )}

      {/* Customer & Cardholder Summary */}
      {user && (
        <Card className="border-emerald-500/20 bg-gradient-to-r from-[var(--card)] via-[var(--card)] to-emerald-500/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)]/15 text-[var(--accent)]">
                <UserCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold">{user.fullName}</div>
                <div className="text-xs text-[var(--muted-foreground)]">{user.email}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant={user.kycStatus === 'approved' ? 'success' : 'warning'}>
                KYC: {user.kycStatus}
              </Badge>
              <Badge variant={user.mfaEnabled ? 'success' : 'secondary'}>
                <ShieldCheck className="mr-1 h-3 w-3" />
                MFA: {user.mfaEnabled ? 'Enabled' : 'Off'}
              </Badge>
              <Badge variant="outline">
                <CreditCard className="mr-1 h-3 w-3" />
                {activeCardsCount} Active / {cards.length} Total
              </Badge>
            </div>
          </CardContent>
        </Card>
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
      ) : cards.length === 0 ? (
        <Card className="overflow-hidden">
          <CardContent className="grid items-center gap-6 py-8 md:grid-cols-2">
            <VirtualCard3D
              id={user?.id || 'preview-card'}
              last4="0000"
              cardToken="tok_preview_pending"
              status="active"
              cardholderName={user?.fullName || 'NOVABANK MEMBER'}
              showControls={false}
            />
            <div className="space-y-3 text-sm">
              <div className="font-semibold">No virtual cards issued yet</div>
              <p className="text-[var(--muted-foreground)]">
                Issue your first virtual debit card linked to your account to view its card number,
                expiry date, CVV, and real-time spend controls.
              </p>
              <Button
                variant="accent"
                disabled={!issueAccountId || issueCardMutation.isPending}
                onClick={() => issueCardMutation.mutate()}
              >
                <Plus className="h-4 w-4" />
                {issueCardMutation.isPending ? 'Issuing...' : 'Issue Your First Card'}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="animate-fade-up grid gap-6 md:grid-cols-2">
          {cards.map((card) => {
            const frozen = card.status === 'frozen';
            const linkedAccount = accounts.find((acc) => acc.id === card.accountId);
            const issuedDate = new Date(card.createdAt).toLocaleDateString('en-IN', {
              dateStyle: 'medium',
            });
            return (
              <Card
                key={card.id}
                data-testid={`card-tile-${card.last4}`}
                className="overflow-hidden transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg"
              >
                <CardContent className="space-y-4 pt-5">
                  <VirtualCard3D
                    id={card.id}
                    last4={card.last4}
                    cardToken={card.cardToken}
                    status={card.status}
                    createdAt={card.createdAt}
                    cardholderName={user?.fullName || 'NOVABANK MEMBER'}
                    showControls
                  />

                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border)] bg-[var(--muted)]/50 p-3.5 text-xs">
                    <div>
                      <div className="text-[var(--muted-foreground)]">Cardholder</div>
                      <div className="truncate font-semibold">{user?.fullName || 'Member'}</div>
                    </div>
                    <div>
                      <div className="text-[var(--muted-foreground)]">Linked Account</div>
                      <div className="font-mono font-semibold">
                        {linkedAccount
                          ? `${linkedAccount.type.toUpperCase()} ${maskAccountNumber(linkedAccount.accountNumber)}`
                          : 'Primary Account'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--muted-foreground)]">Customer Email</div>
                      <div className="truncate font-medium">{user?.email || '—'}</div>
                    </div>
                    <div>
                      <div className="text-[var(--muted-foreground)]">Issued On</div>
                      <div className="font-medium">{issuedDate}</div>
                    </div>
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
