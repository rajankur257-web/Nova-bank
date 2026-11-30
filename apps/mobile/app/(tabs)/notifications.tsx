import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { mobileApi } from '../../src/lib/api-client';
import { useMobileSession } from '../../src/lib/session-context';

interface NotificationItem {
  id: string;
  eventType: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export default function NotificationsTabScreen() {
  const { user, isOffline, deviceIntegrity } = useMobileSession();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      setError(null);
      const res = await mobileApi.request<{ items: NotificationItem[] }>('/notifications');
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications');
    }
  }, []);

  useEffect(() => {
    if (user) void loadNotifications();
  }, [user, loadNotifications]);

  async function markRead(id: string) {
    await mobileApi.request(`/notifications/${id}/read`, { method: 'POST' });
    await loadNotifications();
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      <View style={styles.securityCard}>
        <Text style={styles.secTitle}>Mobile Security Baseline</Text>
        <Text style={styles.secLine}>
          • Token Storage: expo-secure-store only (backup disabled)
        </Text>
        <Text style={styles.secLine}>
          • Biometrics & Auto-Lock: 60s inactivity + AppState shield
        </Text>
        <Text style={styles.secLine}>
          • Integrity Check: {deviceIntegrity.compromised ? 'Warning active' : 'Verified clean'}
        </Text>
        <Text style={styles.secLine}>
          • Connectivity: {isOffline ? 'Offline (transfers disabled)' : 'Online & live-verified'}
        </Text>
      </View>

      {error ? <Text style={styles.errorBox}>{error}</Text> : null}

      <Text style={styles.sectionTitle}>In-App Alerts & Activity</Text>
      {items.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.meta}>No notifications received yet.</Text>
        </View>
      ) : (
        items.map((n) => (
          <View key={n.id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.itemTitle}>{n.title}</Text>
              {!n.readAt ? (
                <Pressable style={styles.readBtn} onPress={() => void markRead(n.id)}>
                  <Text style={styles.readBtnText}>Mark read</Text>
                </Pressable>
              ) : (
                <Text style={styles.meta}>Read</Text>
              )}
            </View>
            <Text style={styles.itemBody}>{n.body}</Text>
            <Text style={styles.meta}>{new Date(n.createdAt).toLocaleString('en-IN')}</Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f6f8fb' },
  container: { padding: 16, gap: 12 },
  securityCard: {
    backgroundColor: '#0c1426',
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  secTitle: { fontSize: 15, fontWeight: '700', color: '#34d399', marginBottom: 4 },
  secLine: { fontSize: 12, color: '#cbd5e1' },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0b1324', marginTop: 4 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dde5f0',
    padding: 14,
    gap: 6,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemTitle: { fontSize: 14, fontWeight: '700', color: '#0f172a', flex: 1 },
  itemBody: { fontSize: 13, color: '#334155' },
  meta: { fontSize: 11, color: '#64748b' },
  readBtn: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  readBtnText: { fontSize: 11, fontWeight: '700', color: '#0f172a' },
  errorBox: { backgroundColor: '#fee2e2', color: '#991b1b', padding: 12, borderRadius: 10 },
});
