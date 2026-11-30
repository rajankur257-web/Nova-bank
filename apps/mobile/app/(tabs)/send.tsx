import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { mobileApi, MobileApiError } from '../../src/lib/api-client';
import { formatPaise, maskAccountNumber, rupeesInputToPaise } from '../../src/lib/money-ui';
import { useMobileSession } from '../../src/lib/session-context';

interface AccountItem {
  id: string;
  type: string;
  accountNumber: string;
  balancePaise: string;
  currency: 'INR';
}

interface PayeeItem {
  id: string;
  name: string;
  accountNumber: string;
  destinationAccountId: string | null;
}

interface TransferReceipt {
  id: string;
  amountPaise: string;
  currency: 'INR';
  state: string;
  riskDecision: string;
}

export default function SendMoneyTabScreen() {
  const { user, isOffline, recordActivity } = useMobileSession();
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [payees, setPayees] = useState<PayeeItem[]>([]);
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [amountRupees, setAmountRupees] = useState('500');
  const [description, setDescription] = useState('Mobile transfer');
  const [stepUpCredential, setStepUpCredential] = useState('');
  const [needsStepUp, setNeedsStepUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TransferReceipt | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [accRes, payeeRes] = await Promise.all([
        mobileApi.request<{ accounts: AccountItem[] }>('/accounts'),
        mobileApi.request<{ items: PayeeItem[] }>('/payees'),
      ]);
      setAccounts(accRes.accounts);
      setPayees(payeeRes.items);
      if (accRes.accounts[0]) setFromAccountId(accRes.accounts[0].id);
      const firstDest = payeeRes.items.find((p) => p.destinationAccountId)?.destinationAccountId;
      if (firstDest) setToAccountId(firstDest);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payees');
    }
  }, []);

  useEffect(() => {
    if (user) void loadData();
  }, [user, loadData]);

  async function submitTransfer() {
    recordActivity();
    setError(null);
    setReceipt(null);

    if (isOffline) {
      setError('Offline safety mode: transfers cannot be queued or sent offline.');
      return;
    }

    const amountPaise = rupeesInputToPaise(amountRupees);
    if (!amountPaise) {
      setError('Enter a valid positive INR amount.');
      return;
    }
    if (!fromAccountId || !toAccountId.trim()) {
      setError('Choose a source account and destination recipient.');
      return;
    }

    setSubmitting(true);
    try {
      let stepUpToken: string | undefined;
      if (needsStepUp || amountPaise > 1_000_000n) {
        if (!stepUpCredential.trim()) {
          setNeedsStepUp(true);
          setError(
            user?.mfaEnabled
              ? 'Enter your 6-digit TOTP code for step-up authorization.'
              : 'Enter your account password for step-up authorization.',
          );
          setSubmitting(false);
          return;
        }
        const stepUp = await mobileApi.request<{ stepUpToken: string }>('/auth/step-up', {
          method: 'POST',
          body: {
            action: 'transfer',
            ...(user?.mfaEnabled
              ? { totpCode: stepUpCredential.trim() }
              : { password: stepUpCredential }),
          },
        });
        stepUpToken = stepUp.stepUpToken;
      }

      const idempotencyKey = `mob-tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const tx = await mobileApi.request<TransferReceipt>('/transfers', {
        method: 'POST',
        isMoneyMoving: true,
        headers: {
          'Idempotency-Key': idempotencyKey,
          ...(stepUpToken ? { 'X-Step-Up-Token': stepUpToken } : {}),
        },
        body: {
          fromAccountId,
          toAccountId: toAccountId.trim(),
          amountPaise: amountPaise.toString(),
          currency: 'INR',
          description: description.trim() || 'Mobile transfer',
        },
      });
      setReceipt(tx);
      setStepUpCredential('');
      setNeedsStepUp(false);
      await loadData();
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'MFA_REQUIRED') {
        setNeedsStepUp(true);
        setError('Step-up authentication required. Enter credential below and retry.');
      } else {
        setError(err instanceof Error ? err.message : 'Transfer failed');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      {error ? <Text style={styles.errorBox}>{error}</Text> : null}

      {receipt ? (
        <View style={styles.successCard}>
          <Text style={styles.successTitle}>Transfer {receipt.state}</Text>
          <Text style={styles.successAmount}>
            {formatPaise(receipt.amountPaise, receipt.currency)}
          </Text>
          <Text style={styles.meta}>
            ID: {receipt.id} · Risk: {receipt.riskDecision}
          </Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.label}>Source Account</Text>
        {accounts.map((acc) => (
          <Pressable
            key={acc.id}
            style={[styles.optionBtn, fromAccountId === acc.id && styles.optionSelected]}
            onPress={() => setFromAccountId(acc.id)}
          >
            <Text style={styles.optionTitle}>
              {acc.type.toUpperCase()} {maskAccountNumber(acc.accountNumber)}
            </Text>
            <Text style={styles.optionSub}>{formatPaise(acc.balancePaise, acc.currency)}</Text>
          </Pressable>
        ))}

        <Text style={styles.label}>Saved Payees</Text>
        {payees
          .filter((p) => Boolean(p.destinationAccountId))
          .map((p) => (
            <Pressable
              key={p.id}
              style={[
                styles.optionBtn,
                toAccountId === p.destinationAccountId && styles.optionSelected,
              ]}
              onPress={() => setToAccountId(p.destinationAccountId ?? '')}
            >
              <Text style={styles.optionTitle}>{p.name}</Text>
              <Text style={styles.optionSub}>{p.accountNumber}</Text>
            </Pressable>
          ))}

        <Text style={styles.label}>Destination Account UUID</Text>
        <TextInput
          style={styles.input}
          value={toAccountId}
          onChangeText={setToAccountId}
          placeholder="Destination Account UUID"
          autoCapitalize="none"
        />

        <Text style={styles.label}>Amount (INR)</Text>
        <TextInput
          style={styles.input}
          keyboardType="decimal-pad"
          value={amountRupees}
          onChangeText={setAmountRupees}
          placeholder="500"
        />

        <Text style={styles.label}>Description</Text>
        <TextInput
          style={styles.input}
          value={description}
          onChangeText={setDescription}
          placeholder="Transfer note"
        />

        <Pressable style={styles.stepUpToggle} onPress={() => setNeedsStepUp((prev) => !prev)}>
          <Text style={styles.meta}>
            {needsStepUp ? '☑ Step-up verification enabled' : '☐ Require step-up verification'}
          </Text>
        </Pressable>

        {(needsStepUp || (rupeesInputToPaise(amountRupees) ?? 0n) > 1_000_000n) && (
          <View style={styles.stepUpBox}>
            <Text style={styles.label}>
              {user?.mfaEnabled ? 'Step-Up 6-Digit TOTP Code' : 'Step-Up Account Password'}
            </Text>
            <TextInput
              style={styles.input}
              secureTextEntry={!user?.mfaEnabled}
              value={stepUpCredential}
              onChangeText={setStepUpCredential}
              placeholder={user?.mfaEnabled ? '123456' : 'Confirm password'}
            />
          </View>
        )}

        <Pressable
          style={[styles.submitBtn, (submitting || isOffline) && styles.disabledBtn]}
          disabled={submitting || isOffline}
          onPress={() => void submitTransfer()}
        >
          <Text style={styles.submitText}>
            {isOffline
              ? 'Offline — Transfers Disabled'
              : submitting
                ? 'Sending Transfer...'
                : 'Authorize & Send'}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f6f8fb' },
  container: { padding: 16, gap: 14 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#dde5f0',
    padding: 16,
    gap: 10,
  },
  label: { fontSize: 13, fontWeight: '700', color: '#0f172a', marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
  },
  optionBtn: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    padding: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  optionSelected: { borderColor: '#059669', backgroundColor: '#ecfdf5' },
  optionTitle: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  optionSub: { fontSize: 12, color: '#475569' },
  stepUpToggle: { paddingVertical: 4 },
  stepUpBox: { backgroundColor: '#f1f5f9', borderRadius: 10, padding: 10, gap: 6 },
  submitBtn: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 6,
  },
  disabledBtn: { opacity: 0.45 },
  submitText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
  errorBox: {
    backgroundColor: '#fee2e2',
    color: '#991b1b',
    padding: 12,
    borderRadius: 10,
    fontSize: 13,
  },
  successCard: {
    backgroundColor: '#d1fae5',
    borderRadius: 14,
    padding: 16,
    gap: 4,
  },
  successTitle: { fontSize: 14, fontWeight: '700', color: '#065f46' },
  successAmount: { fontSize: 24, fontWeight: '800', color: '#064e3b' },
  meta: { fontSize: 12, color: '#334155' },
});
