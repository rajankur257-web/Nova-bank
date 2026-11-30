import { formatMoney } from '@novabank/shared';
import { StyleSheet, Text, View } from 'react-native';

export default function HomeScreen() {
  const sampleBalance = formatMoney(250_000n, 'INR');

  return (
    <View style={styles.container}>
      <Text style={styles.title}>NovaBank Mobile</Text>
      <Text style={styles.subtitle}>Simulated INR · {sampleBalance}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#ffffff',
  },
  title: {
    fontSize: 24,
    fontWeight: '600',
    color: '#0f172a',
  },
  subtitle: {
    marginTop: 8,
    fontSize: 15,
    color: '#64748b',
  },
});
