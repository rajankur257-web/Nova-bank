'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Lock, ShieldAlert, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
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
import { ApiClientError, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatPaise, maskAccountNumber, rupeesInputToPaise } from '@/lib/money-ui';

interface AccountItem {
  id: string;
  type: 'savings' | 'current';
  status: string;
  accountNumber: string;
  currency: 'INR';
  balancePaise: string;
}

interface PayeeItem {
  id: string;
  name: string;
  accountNumber: string;
  ifscCode: string;
  destinationAccountId: string | null;
  coolingUntil: string;
  coolingActive: boolean;
}

interface TransferResponse {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amountPaise: string;
  currency: 'INR';
  state: 'initiated' | 'held_for_review' | 'completed' | 'failed' | 'reversed';
  riskDecision: 'allow' | 'step_up' | 'hold' | 'block';
  riskScore: number;
  createdAt: string;
}

type Step = 'payee' | 'amount' | 'review' | 'step_up' | 'success';

const STEP_UP_THRESHOLD_PAISE = 1_000_000n; // ₹10,000.00 default env threshold

function generateIdempotencyKey(): string {
  if (typeof window !== 'undefined' && typeof window.crypto?.randomUUID === 'function') {
    return `web-tx-${window.crypto.randomUUID()}`;
  }
  return `web-tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function SendMoneyContent() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const preselectedPayeeId = searchParams.get('payeeId');

  const [step, setStep] = useState<Step>('payee');
  const [fromAccountId, setFromAccountId] = useState('');
  const [selectedPayeeId, setSelectedPayeeId] = useState('');
  const [manualToAccountId, setManualToAccountId] = useState('');
  const [amountRupees, setAmountRupees] = useState('500');
  const [description, setDescription] = useState('Simulated transfer');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());
  const [requireStepUp, setRequireStepUp] = useState(false);

  // Step-up state
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpTotp, setStepUpTotp] = useState('');

  // Quick-add payee modal state
  const [addPayeeOpen, setAddPayeeOpen] = useState(false);
  const [newPayeeName, setNewPayeeName] = useState('');
  const [newPayeeAccNo, setNewPayeeAccNo] = useState('');
  const [newPayeeIfsc, setNewPayeeIfsc] = useState('NOVA0000001');
  const [payeeError, setPayeeError] = useState<string | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [completedTransfer, setCompletedTransfer] = useState<TransferResponse | null>(null);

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

  const accounts = accountsQuery.data?.accounts ?? [];
  const payees = payeesQuery.data?.items ?? [];

  useEffect(() => {
    if (!fromAccountId && accounts[0]) {
      setFromAccountId(accounts[0].id);
    }
  }, [accounts, fromAccountId]);

  useEffect(() => {
    if (preselectedPayeeId && payees.some((p) => p.id === preselectedPayeeId)) {
      setSelectedPayeeId(preselectedPayeeId);
    } else if (!selectedPayeeId && payees[0]) {
      setSelectedPayeeId(payees[0].id);
    }
  }, [preselectedPayeeId, payees, selectedPayeeId]);

  const selectedPayee = payees.find((p) => p.id === selectedPayeeId) ?? null;
  const resolvedToAccountId = selectedPayee?.destinationAccountId || manualToAccountId.trim();
  const parsedAmountPaise = rupeesInputToPaise(amountRupees);
  const fromAccount = accounts.find((a) => a.id === fromAccountId) ?? null;

  const addPayeeMutation = useMutation({
    mutationFn: () =>
      apiRequest<PayeeItem>('/payees', {
        method: 'POST',
        body: {
          name: newPayeeName.trim(),
          accountNumber: newPayeeAccNo.trim(),
          ifscCode: newPayeeIfsc.trim().toUpperCase(),
        },
      }),
    onSuccess: async (created) => {
      setAddPayeeOpen(false);
      setPayeeError(null);
      setNewPayeeName('');
      setNewPayeeAccNo('');
      await queryClient.invalidateQueries({ queryKey: ['payees'] });
      setSelectedPayeeId(created.id);
    },
    onError: (err) => {
      setPayeeError(err instanceof Error ? err.message : 'Unable to add payee');
    },
  });

  const executeTransferMutation = useMutation({
    mutationFn: async (stepUpToken?: string) => {
      if (!parsedAmountPaise || !resolvedToAccountId) {
        throw new Error('Select a valid payee and amount');
      }
      return apiRequest<TransferResponse>('/transfers', {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey,
          ...(stepUpToken ? { 'X-Step-Up-Token': stepUpToken } : {}),
        },
        body: {
          fromAccountId,
          toAccountId: resolvedToAccountId,
          amountPaise: parsedAmountPaise.toString(),
          currency: 'INR',
          description: description.trim() || 'Account transfer',
        },
      });
    },
    onSuccess: async (data) => {
      setCompletedTransfer(data);
      setFormError(null);
      setStep('success');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['insights'] }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === 'MFA_REQUIRED') {
        setRequireStepUp(true);
        setFormError('Additional security verification is required for this transfer.');
        setStep('step_up');
      } else {
        setFormError(err instanceof Error ? err.message : 'Transfer failed');
      }
    },
  });

  const stepUpAndTransferMutation = useMutation({
    mutationFn: async () => {
      const stepUp = await apiRequest<{ stepUpToken: string }>('/auth/step-up', {
        method: 'POST',
        body: {
          action: 'transfer',
          ...(user?.mfaEnabled ? { totpCode: stepUpTotp.trim() } : { password: stepUpPassword }),
        },
      });
      return stepUp.stepUpToken;
    },
    onSuccess: (token) => {
      setStepUpPassword('');
      setStepUpTotp('');
      executeTransferMutation.mutate(token);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Step-up verification failed');
    },
  });

  function handleNextFromPayee() {
    setFormError(null);
    if (!fromAccountId) {
      setFormError('Choose a source account.');
      return;
    }
    if (!resolvedToAccountId) {
      setFormError('Select a payee with a valid NovaBank account or enter a recipient account ID.');
      return;
    }
    if (resolvedToAccountId === fromAccountId) {
      setFormError('Source and destination accounts must differ.');
      return;
    }
    setStep('amount');
  }

  function handleNextFromAmount() {
    setFormError(null);
    if (!parsedAmountPaise) {
      setFormError('Enter a valid positive INR amount (up to 2 decimal places).');
      return;
    }
    if (fromAccount && BigInt(fromAccount.balancePaise) < parsedAmountPaise) {
      setFormError('Insufficient funds in the selected source account.');
      return;
    }
    setStep('review');
  }

  function handleConfirmReview() {
    setFormError(null);
    if (requireStepUp || (parsedAmountPaise && parsedAmountPaise > STEP_UP_THRESHOLD_PAISE)) {
      setStep('step_up');
      return;
    }
    executeTransferMutation.mutate(undefined);
  }

  function handleStepUpSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (user?.mfaEnabled && !/^\d{6}$/.test(stepUpTotp.trim())) {
      setFormError('Enter your 6-digit authenticator code.');
      return;
    }
    if (!user?.mfaEnabled && !stepUpPassword) {
      setFormError('Enter your password to authorize this transfer.');
      return;
    }
    stepUpAndTransferMutation.mutate();
  }

  const stepsOrder: Array<{ id: Step; num: string; label: string }> = [
    { id: 'payee', num: '1', label: 'Payee' },
    { id: 'amount', num: '2', label: 'Amount' },
    { id: 'review', num: '3', label: 'Review' },
    { id: 'step_up', num: '4', label: 'Verify' },
    { id: 'success', num: '5', label: 'Receipt' },
  ];
  const activeStepIdx = stepsOrder.findIndex((s) => s.id === step);

  return (
    <AppShell title="Send Money">
      {/* Animated Stepper */}
      <ol
        className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-3 shadow-xs"
        aria-label="Send money steps"
      >
        {stepsOrder.map((s, idx) => {
          const isCurrent = idx === activeStepIdx;
          const isDone = idx < activeStepIdx;
          return (
            <li key={s.id} className="flex flex-1 items-center gap-2 last:flex-none">
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-all duration-300 ${
                    isCurrent
                      ? 'bg-[var(--accent)] text-[var(--accent-foreground)] shadow-sm ring-4 ring-[var(--accent)]/20'
                      : isDone
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-[var(--muted)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {isDone ? '✓' : s.num}
                </span>
                <span
                  className={`hidden text-xs font-medium sm:inline ${
                    isCurrent ? 'text-[var(--foreground)]' : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  {s.label}
                </span>
              </div>
              {idx < stepsOrder.length - 1 && (
                <div className="h-0.5 flex-1 rounded-full bg-[var(--border)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                    style={{ width: isDone ? '100%' : '0%' }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {formError && (
        <Alert variant="destructive" role="alert" className="mx-auto max-w-3xl">
          {formError}
        </Alert>
      )}

      {accountsQuery.isLoading || payeesQuery.isLoading ? (
        <Skeleton className="mx-auto h-72 w-full max-w-3xl" />
      ) : (
        <Card className="animate-fade-up mx-auto w-full max-w-3xl shadow-md">
          {step === 'payee' && (
            <>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Step 1: Choose Source &amp; Payee</CardTitle>
                  <Button variant="outline" size="sm" onClick={() => setAddPayeeOpen(true)}>
                    <UserPlus className="h-4 w-4" />
                    Add Payee
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="send-from-account">From Account</Label>
                  <Select
                    id="send-from-account"
                    value={fromAccountId}
                    onChange={(e) => setFromAccountId(e.target.value)}
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.type.toUpperCase()} {maskAccountNumber(acc.accountNumber)} —{' '}
                        {formatPaise(acc.balancePaise, acc.currency)}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Select Saved Payee</Label>
                  {payees.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border)] p-4 text-sm text-[var(--muted-foreground)]">
                      No saved payees yet. Click <strong>Add Payee</strong> above (try Diya Patel:
                      account <code className="font-mono">400010000027</code>).
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {payees.map((p) => {
                        const selected = selectedPayeeId === p.id;
                        const initials = p.name
                          .split(' ')
                          .map((part) => part[0])
                          .join('')
                          .slice(0, 2)
                          .toUpperCase();
                        return (
                          <button
                            key={p.id}
                            type="button"
                            data-testid={`payee-option-${p.accountNumber}`}
                            onClick={() => {
                              setSelectedPayeeId(p.id);
                              setManualToAccountId('');
                            }}
                            className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 ${
                              selected
                                ? 'border-[var(--accent)] bg-[var(--accent)]/10 shadow-sm ring-1 ring-[var(--accent)]/30'
                                : 'border-[var(--border)] hover:bg-[var(--muted)]/60'
                            }`}
                          >
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/15 text-xs font-bold text-[var(--accent)]">
                              {initials}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-sm font-semibold">{p.name}</span>
                                {p.coolingActive && <Badge variant="warning">Cooling</Badge>}
                              </div>
                              <div className="mt-0.5 font-mono text-xs text-[var(--muted-foreground)]">
                                {p.accountNumber} · {p.ifscCode}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="manual-account-id">Or Destination Account ID (optional)</Label>
                  <Input
                    id="manual-account-id"
                    value={manualToAccountId}
                    onChange={(e) => {
                      setManualToAccountId(e.target.value);
                      if (e.target.value.trim()) setSelectedPayeeId('');
                    }}
                    placeholder="Paste UUID for direct internal account transfer"
                  />
                </div>

                <div className="flex justify-end">
                  <Button onClick={handleNextFromPayee}>
                    Continue to Amount
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </>
          )}

          {step === 'amount' && (
            <>
              <CardHeader>
                <CardTitle>Step 2: Enter Amount &amp; Purpose</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="send-amount">Amount (INR)</Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-[var(--muted-foreground)]">
                      ₹
                    </span>
                    <Input
                      id="send-amount"
                      inputMode="decimal"
                      className="tabular-money h-14 pl-10 text-3xl font-bold tracking-tight"
                      value={amountRupees}
                      onChange={(e) => setAmountRupees(e.target.value)}
                      placeholder="500.00"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {['250', '500', '2500', '12000'].map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        size="sm"
                        variant={amountRupees === preset ? 'accent' : 'outline'}
                        onClick={() => setAmountRupees(preset)}
                      >
                        ₹{Number(preset).toLocaleString('en-IN')}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="send-description">Payment Note</Label>
                  <Input
                    id="send-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Dinner split, rent, utilities..."
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
                  <input
                    type="checkbox"
                    checked={
                      requireStepUp ||
                      Boolean(parsedAmountPaise && parsedAmountPaise > STEP_UP_THRESHOLD_PAISE)
                    }
                    onChange={(e) => setRequireStepUp(e.target.checked)}
                  />
                  Require step-up verification prompt before sending (mandatory above ₹10,000.00)
                </label>

                <div className="flex justify-between">
                  <Button variant="outline" onClick={() => setStep('payee')}>
                    <ArrowLeft className="h-4 w-4" />
                    Back
                  </Button>
                  <Button onClick={handleNextFromAmount}>
                    Review Transfer
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </>
          )}

          {step === 'review' && (
            <>
              <CardHeader>
                <CardTitle>Step 3: Review &amp; Confirm</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] text-sm">
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-[var(--muted-foreground)]">From</dt>
                    <dd className="font-mono font-medium">
                      {fromAccount ? maskAccountNumber(fromAccount.accountNumber) : fromAccountId}
                    </dd>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-[var(--muted-foreground)]">Recipient</dt>
                    <dd className="font-medium">
                      {selectedPayee
                        ? `${selectedPayee.name} (${selectedPayee.accountNumber})`
                        : resolvedToAccountId}
                    </dd>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-[var(--muted-foreground)]">Amount</dt>
                    <dd className="tabular-money text-base font-bold">
                      {parsedAmountPaise ? formatPaise(parsedAmountPaise, 'INR') : '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-[var(--muted-foreground)]">Description</dt>
                    <dd>{description || 'Account transfer'}</dd>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <dt className="text-[var(--muted-foreground)]">Idempotency-Key</dt>
                    <dd className="max-w-[220px] truncate font-mono text-xs">{idempotencyKey}</dd>
                  </div>
                </dl>

                <div className="flex justify-between">
                  <Button variant="outline" onClick={() => setStep('amount')}>
                    <ArrowLeft className="h-4 w-4" />
                    Back
                  </Button>
                  <Button
                    variant="accent"
                    disabled={executeTransferMutation.isPending}
                    onClick={handleConfirmReview}
                  >
                    {executeTransferMutation.isPending ? 'Sending...' : 'Authorize & Send'}
                  </Button>
                </div>
              </CardContent>
            </>
          )}

          {step === 'step_up' && (
            <>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ShieldAlert className="h-5 w-5 text-[var(--accent)]" />
                  Step 4: Step-Up Verification
                </CardTitle>
                <CardDescription>
                  Confirm your {user?.mfaEnabled ? '6-digit TOTP code' : 'account password'} to
                  authorize{' '}
                  <strong className="tabular-money">
                    {parsedAmountPaise ? formatPaise(parsedAmountPaise, 'INR') : ''}
                  </strong>
                  .
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleStepUpSubmit} className="space-y-4">
                  {user?.mfaEnabled ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="stepup-totp">6-digit Authenticator Code</Label>
                      <Input
                        id="stepup-totp"
                        inputMode="numeric"
                        maxLength={6}
                        value={stepUpTotp}
                        onChange={(e) => setStepUpTotp(e.target.value)}
                        placeholder="123456"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Label htmlFor="stepup-password">Confirm Account Password</Label>
                      <Input
                        id="stepup-password"
                        type="password"
                        value={stepUpPassword}
                        onChange={(e) => setStepUpPassword(e.target.value)}
                        placeholder="Enter password to confirm"
                      />
                    </div>
                  )}

                  <div className="flex justify-between">
                    <Button type="button" variant="outline" onClick={() => setStep('review')}>
                      <ArrowLeft className="h-4 w-4" />
                      Back
                    </Button>
                    <Button
                      type="submit"
                      variant="accent"
                      disabled={
                        stepUpAndTransferMutation.isPending || executeTransferMutation.isPending
                      }
                    >
                      <Lock className="h-4 w-4" />
                      {stepUpAndTransferMutation.isPending || executeTransferMutation.isPending
                        ? 'Authorizing...'
                        : 'Verify & Complete Transfer'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </>
          )}

          {step === 'success' && completedTransfer && (
            <>
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500 ring-4 ring-emerald-500/15">
                    <CheckCircle2 className="h-7 w-7" />
                  </div>
                  <div>
                    <CardTitle data-testid="transfer-success-title">
                      {completedTransfer.state === 'held_for_review'
                        ? 'Transfer Held for Risk Review'
                        : 'Transfer Completed'}
                    </CardTitle>
                    <CardDescription className="font-mono text-xs">
                      Ref: {completedTransfer.id}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="relative overflow-hidden rounded-2xl border border-emerald-400/20 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-950 p-6 text-white shadow-lg">
                  <div className="animate-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent" />
                  <div className="text-xs uppercase tracking-wider text-slate-300">
                    Amount Transferred
                  </div>
                  <div className="tabular-money mt-1 text-3xl font-bold">
                    {formatPaise(completedTransfer.amountPaise, completedTransfer.currency)}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge
                      variant={completedTransfer.state === 'completed' ? 'success' : 'warning'}
                    >
                      {completedTransfer.state}
                    </Badge>
                    <Badge variant="outline" className="border-white/20 text-slate-200">
                      Risk: {completedTransfer.riskDecision}
                    </Badge>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link href="/dashboard">
                    <Button variant="default">Back to Dashboard</Button>
                  </Link>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setCompletedTransfer(null);
                      setIdempotencyKey(generateIdempotencyKey());
                      setStep('payee');
                    }}
                  >
                    Send Another Payment
                  </Button>
                </div>
              </CardContent>
            </>
          )}
        </Card>
      )}

      <Dialog
        open={addPayeeOpen}
        onClose={() => {
          setAddPayeeOpen(false);
          setPayeeError(null);
        }}
        title="Add New Payee"
        description="New payees carry a 30-minute cooling-off cap (₹1,000.00 max on initial transfer)."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addPayeeMutation.mutate();
          }}
          className="space-y-4"
        >
          {payeeError && (
            <Alert variant="destructive" role="alert">
              {payeeError}
            </Alert>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="quick-payee-name">Recipient Name</Label>
            <Input
              id="quick-payee-name"
              required
              value={newPayeeName}
              onChange={(e) => setNewPayeeName(e.target.value)}
              placeholder="Diya Patel"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="quick-payee-account">NovaBank Account Number</Label>
            <Input
              id="quick-payee-account"
              required
              value={newPayeeAccNo}
              onChange={(e) => setNewPayeeAccNo(e.target.value)}
              placeholder="400010000027"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="quick-payee-ifsc">IFSC Code</Label>
            <Input
              id="quick-payee-ifsc"
              required
              value={newPayeeIfsc}
              onChange={(e) => setNewPayeeIfsc(e.target.value)}
              placeholder="NOVA0000001"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAddPayeeOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={addPayeeMutation.isPending}>
              {addPayeeMutation.isPending ? 'Saving...' : 'Save Payee'}
            </Button>
          </div>
        </form>
      </Dialog>
    </AppShell>
  );
}

export default function SendMoneyPage() {
  return (
    <Suspense
      fallback={
        <AppShell title="Send Money">
          <Skeleton className="h-64 w-full max-w-2xl" />
        </AppShell>
      }
    >
      <SendMoneyContent />
    </Suspense>
  );
}
