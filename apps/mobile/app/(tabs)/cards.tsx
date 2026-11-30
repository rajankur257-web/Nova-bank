import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { mobileApi } from '../../src/lib/api-client';
import { formatPaise } from '../../src/lib/money-ui';
import { useMobileSession } from '../../src/lib/session-context';

interface AccountItem {
  id: string;
}

interface CardItem {
  id: string;
  last4: string;
  status: 'active' | 'frozen' | 'cancelled';
  dailyLimitPaise: string;
  perTxLimitPaise: string;
}

export default function CardsTabScreen() {
  const { user, isOffline, recordActivity } = useMobileSession();
  const [cards, setCards] = useState<CardItem[]>([]);
  const [primaryAccountId, setPrimaryAccountId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCards = useCallback(async () => {
    try {
      setError(null);
      const [cardsRes, accRes] = await Promise.all([
        mobileApi.request<{ items: CardItem[] }>('/cards'),
        mobileApi.request<{ accounts: AccountItem[] }>('/accounts'),
      ]);
      setCards(cardsRes.items);
      setPrimaryAccountId(accRes.accounts[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cards');
    }
  }, []);

  useEffect(() => {
    if (user) void loadCards();
  }, [user, loadCards]);

  async function issueCard() {
    if (!primaryAccountId || isOffline) return;
    recordActivity();
    setError(null);
    try {
      await mobileApi.request('/cards', {
        method: 'POST',
        isMoneyMoving: true,
        body: { accountId: primaryAccountId },
      });
      await loadCards();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue card');
    }
  }

  async function toggleFreeze(card: CardItem, nextFreeze: boolean) {
    if (isOffline) return;
    recordActivity();
    setError(null);
    setStatusMessage(null);
    try {
      await mobileApi.request(`/cards/${card.id}/${nextFreeze ? 'freeze' : 'unfreeze'}`, {
        method: 'POST',
        isMoneyMoving: true,
      });
      await loadCards();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle card freeze');
    }
  }

  async function testAuthorizeCharge(card: CardItem) {
    if (isOffline) return;
    recordActivity();
    setError(null);
    setStatusMessage(null);
    try {
      const res = await mobileApi.request<{ approved: boolean; last4: string }>(
        `/cards/${card.id}/authorize`,
        {
          method: 'POST',
          isMoneyMoving: true,
          body: { amountPaise: '50000', merchant: 'Simulated POS Terminal' },
        },
      );
      setStatusMessage(
        `Charge approved on card •••• ${res.last4} for ${formatPaise('50000', 'INR')}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Card authorization declined');
    }
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      {statusMessage ? <Text style={styles.successBox}>{statusMessage}</Text> : null}
      {error ? <Text style={styles.errorBox}>{error}</Text> : null}

      <Pressable
        style={[styles.issueBtn, (!primaryAccountId || isOffline) && styles.disabledBtn]}
        disabled={!primaryAccountId || isOffline}
        onPress={() => void issueCard()}
      >
        <Text style={styles.issueText}>Issue Virtual Test-BIN Card</Text>
      </Pressable>

      {cards.map((card) => {
        const frozen = card.status === 'frozen';
        return (
          <View key={card.id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.panText}>•••• •••• •••• {card.last4}</Text>
              <Text style={[styles.badge, frozen ? styles.badgeFrozen : styles.badgeActive]}>
                {card.status.toUpperCase()}
              </Text>
            </View>
            <Text style={styles.meta}>
              Daily limit: {formatPaise(card.dailyLimitPaise, 'INR')} · Per-tx:{' '}
              {formatPaise(card.perTxLimitPaise, 'INR')}
            </Text>

            <View style={styles.rowBetween}>
              <Text style={styles.label}>{frozen ? 'Card Frozen' : 'Freeze Card'}</Text>
              <Switch
                value={frozen}
                disabled={isOffline}
                onValueChange={(nextVal) => void toggleFreeze(card, nextVal)}
              />
            </View>

            <Pressable
              style={[styles.testChargeBtn, isOffline && styles.disabledBtn]}
              disabled={isOffline}
              onPress={() => void testAuthorizeCharge(card)}
            >
              <Text style={styles.testChargeText}>Simulate ₹500 POS Charge</Text>
            </Pressable>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f6f8fb' },
  container: { padding: 16, gap: 14 },
  issueBtn: {
    backgroundColor: '#0f172a',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  disabledBtn: { opacity: 0.45 },
  issueText: { color: '#f8fafc', fontWeight: '700', fontSize: 14 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#dde5f0',
    padding: 16,
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  panText: { fontSize: 18, fontWeight: '800', color: '#0b1324' },
  badge: {
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  badgeActive: { backgroundColor: '#d1fae5', color: '#065f46' },
  badgeFrozen: { backgroundColor: '#fee2e2', color: '#991b1b' },
  meta: { fontSize: 12, color: '#64748b' },
  label: { fontSize: 14, fontWeight: '600', color: '#0f172a' },
  testChargeBtn: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  testChargeText: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  successBox: { backgroundColor: '#d1fae5', color: '#065f46', padding: 12, borderRadius: 10 },
  errorBox: { backgroundColor: '#fee2e2', color: '#991b1b', padding: 12, borderRadius: 10 },
});
