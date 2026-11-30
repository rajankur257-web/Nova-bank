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

  const stepsOrder: Array<{ id: Step; label: string }> = [
    { id: 'payee', label: '1. Payee' },
    { id: 'amount', label: '2. Amount' },
    { id: 'review', label: '3. Review' },
    { id: 'step_up', label: '4. Step-up' },
    { id: 'success', label: '5. Receipt' },
  ];

  return (
    <AppShell title="Send Money">
      {/* Progress bar */}
      <ol className="flex flex-wrap gap-2" aria-label="Send money steps">
        {stepsOrder.map((s) => (
          <li key={s.id}>
            <Badge variant={step === s.id ? 'default' : 'outline'}>{s.label}</Badge>
          </li>
        ))}
      </ol>

      {formError && (
        <Alert variant="destructive" role="alert">
          {formError}
        </Alert>
      )}

      {accountsQuery.isLoading || payeesQuery.isLoading ? (
        <Skeleton className="h-64 w-full max-w-2xl" />
      ) : (
        <Card className="max-w-2xl">
          {step === 'payee' && (
            <>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <CardTitle>Step 1: Choose Source & Payee</CardTitle>
                    <CardDescription>
                      Select the account to debit and an approved recipient.
                    </CardDescription>
                  </div>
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
                    <div className="grid gap-2 sm:grid-cols-2">
                      {payees.map((p) => {
                        const selected = selectedPayeeId === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            data-testid={`payee-option-${p.accountNumber}`}
                            onClick={() => {
                              setSelectedPayeeId(p.id);
                              setManualToAccountId('');
                            }}
                            className={`rounded-xl border p-3 text-left transition-colors ${
                              selected
                                ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                                : 'border-[var(--border)] hover:bg-[var(--muted)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold">{p.name}</span>
                              {p.coolingActive && <Badge variant="warning">Cooling</Badge>}
                            </div>
                            <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">
                              {p.accountNumber} · {p.ifscCode}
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
                <CardTitle>Step 2: Enter Amount & Purpose</CardTitle>
                <CardDescription>
                  Converted strictly to integer paise — no floating-point math.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="send-amount">Amount (INR)</Label>
                  <Input
                    id="send-amount"
                    inputMode="decimal"
                    value={amountRupees}
                    onChange={(e) => setAmountRupees(e.target.value)}
                    placeholder="500.00"
                  />
                  <div className="flex flex-wrap gap-2 pt-1">
                    {['250', '500', '2500', '12000'].map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setAmountRupees(preset)}
                      >
                        ₹{preset}
                      </Button>
                    ))}
                  </div>
                  {parsedAmountPaise && (
                    <p className="tabular-money text-xs text-[var(--muted-foreground)]">
                      Exact minor units: <strong>{parsedAmountPaise.toString()} paise</strong> (
                      {formatPaise(parsedAmountPaise, 'INR')})
                    </p>
                  )}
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
                <CardTitle>Step 3: Review & Confirm</CardTitle>
                <CardDescription>
                  Verify recipient and amount. Each request carries an idempotency key for safe
                  retries.
                </CardDescription>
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
                  <CheckCircle2 className="h-8 w-8 text-emerald-500" />
                  <div>
                    <CardTitle data-testid="transfer-success-title">
                      {completedTransfer.state === 'held_for_review'
                        ? 'Transfer Held for Risk Review'
                        : 'Transfer Completed'}
                    </CardTitle>
                    <CardDescription>Transfer ID: {completedTransfer.id}</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-xl bg-[var(--muted)] p-4">
                  <div className="text-xs uppercase text-[var(--muted-foreground)]">
                    Amount Transferred
                  </div>
                  <div className="tabular-money mt-1 text-2xl font-bold">
                    {formatPaise(completedTransfer.amountPaise, completedTransfer.currency)}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Badge
                      variant={completedTransfer.state === 'completed' ? 'success' : 'warning'}
                    >
                      State: {completedTransfer.state}
                    </Badge>
                    <Badge variant="outline">
                      Risk: {completedTransfer.riskDecision} (score {completedTransfer.riskScore})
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
