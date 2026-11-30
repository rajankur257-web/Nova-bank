import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useMobileSession } from '../src/lib/session-context';

export default function IndexGateScreen() {
  const { user, loading } = useMobileSession();

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#059669" />
        <Text style={styles.label}>Verifying secure session...</Text>
      </View>
    );
  }

  return <Redirect href={user ? '/(tabs)' : '/login'} />;
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f6f8fb',
    gap: 12,
  },
  label: {
    fontSize: 14,
    color: '#475569',
  },
});
