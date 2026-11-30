import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { mobileApi } from '../../src/lib/api-client';
import { formatPaise, maskAccountNumber } from '../../src/lib/money-ui';
import { useMobileSession } from '../../src/lib/session-context';

interface AccountItem {
  id: string;
  type: 'savings' | 'current';
  status: string;
  accountNumber: string;
  currency: 'INR';
  balancePaise: string;
}

interface TransactionItem {
  id: string;
  description: string;
  reference: string;
  direction: 'debit' | 'credit';
  amountPaise: string;
  currency: 'INR';
  createdAt: string;
}

export default function DashboardTabScreen() {
  const router = useRouter();
  const { user, lockSession, signOut } = useMobileSession();
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      setError(null);
      const data = await mobileApi.request<{ accounts: AccountItem[] }>('/accounts');
      setAccounts(data.accounts);
      const primary = data.accounts[0];
      if (primary) {
        const txData = await mobileApi.request<{ transactions: TransactionItem[] }>(
          `/accounts/${primary.id}/transactions?limit=6`,
        );
        setTransactions(txData.transactions);
      } else {
        setTransactions([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void loadDashboard();
    }
  }, [user, loadDashboard]);

  const totalPaise = accounts.reduce((sum, acc) => sum + BigInt(acc.balancePaise), 0n);

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadDashboard();
          }}
        />
      }
    >
      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <View style={styles.heroCard}>
        <Text style={styles.heroLabel}>Total Simulated INR Balance</Text>
        {loading ? (
          <ActivityIndicator color="#34d399" />
        ) : (
          <Text style={styles.heroAmount}>{formatPaise(totalPaise, 'INR')}</Text>
        )}
        <Text style={styles.heroMeta}>
          {user?.fullName} · KYC: {user?.kycStatus}
        </Text>
        <View style={styles.heroActions}>
          <Pressable style={styles.actionPrimary} onPress={() => router.push('/(tabs)/send')}>
            <Text style={styles.actionPrimaryText}>Send Money</Text>
          </Pressable>
          <Pressable style={styles.actionSecondary} onPress={lockSession}>
            <Text style={styles.actionSecondaryText}>Lock Now</Text>
          </Pressable>
          <Pressable style={styles.actionSecondary} onPress={() => void signOut()}>
            <Text style={styles.actionSecondaryText}>Sign Out</Text>
          </Pressable>
        </View>
      </View>

      <Text style={styles.sectionTitle}>Your Accounts</Text>
      {accounts.map((acc) => (
        <View key={acc.id} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.accountType}>{acc.type.toUpperCase()}</Text>
            <Text style={styles.badgeText}>{acc.status}</Text>
          </View>
          <Text style={styles.accountBalance}>{formatPaise(acc.balancePaise, acc.currency)}</Text>
          <Text style={styles.accountNumber}>{maskAccountNumber(acc.accountNumber)}</Text>
        </View>
      ))}

      <Text style={styles.sectionTitle}>Recent Activity</Text>
      {transactions.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.mutedText}>No recent transactions.</Text>
        </View>
      ) : (
        transactions.map((tx) => (
          <View key={tx.id} style={styles.txRow}>
            <View style={styles.txInfo}>
              <Text style={styles.txDesc}>{tx.description}</Text>
              <Text style={styles.txMeta}>
                {tx.reference} · {new Date(tx.createdAt).toLocaleDateString('en-IN')}
              </Text>
            </View>
            <Text
              style={[styles.txAmount, tx.direction === 'credit' ? styles.credit : styles.debit]}
            >
              {tx.direction === 'credit' ? '+' : '-'}
              {formatPaise(tx.amountPaise, tx.currency)}
            </Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f6f8fb' },
  container: { padding: 16, gap: 14 },
  errorText: {
    backgroundColor: '#fee2e2',
    color: '#991b1b',
    padding: 10,
    borderRadius: 8,
    fontSize: 13,
  },
  heroCard: {
    backgroundColor: '#0b1324',
    borderRadius: 16,
    padding: 20,
    gap: 8,
  },
  heroLabel: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  heroAmount: { color: '#f8fafc', fontSize: 30, fontWeight: '800' },
  heroMeta: { color: '#34d399', fontSize: 12, fontWeight: '600' },
  heroActions: { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  actionPrimary: {
    backgroundColor: '#10b981',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  actionPrimaryText: { color: '#03150e', fontWeight: '700', fontSize: 13 },
  actionSecondary: {
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
  },
  actionSecondaryText: { color: '#e2e8f0', fontWeight: '600', fontSize: 13 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0b1324', marginTop: 4 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dde5f0',
    padding: 16,
    gap: 6,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  accountType: { fontSize: 12, fontWeight: '700', color: '#52627a' },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#047857',
    backgroundColor: '#d1fae5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
  },
  accountBalance: { fontSize: 22, fontWeight: '800', color: '#0b1324' },
  accountNumber: { fontSize: 12, color: '#64748b' },
  mutedText: { fontSize: 13, color: '#64748b' },
  txRow: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dde5f0',
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  txInfo: { flex: 1, paddingRight: 10 },
  txDesc: { fontSize: 14, fontWeight: '600', color: '#0f172a' },
  txMeta: { fontSize: 11, color: '#64748b', marginTop: 2 },
  txAmount: { fontSize: 14, fontWeight: '700' },
  credit: { color: '#059669' },
  debit: { color: '#0f172a' },
});
