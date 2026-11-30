import { useRouter } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { mobileApi, MobileApiError } from '../src/lib/api-client';
import { useMobileSession, type MobileUser } from '../src/lib/session-context';

interface LoginResponse {
  user: MobileUser;
  accessToken: string;
  refreshToken: string;
}

export default function LoginScreen() {
  const router = useRouter();
  const { establishSession, isOffline } = useMobileSession();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogin() {
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter both email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await mobileApi.request<LoginResponse>('/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: {
          email: email.trim(),
          password,
          ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
          ...(recoveryCode.trim() ? { recoveryCode: recoveryCode.trim() } : {}),
        },
      });
      await establishSession(data.user, data.accessToken, data.refreshToken);
      router.replace('/(tabs)');
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'MFA_REQUIRED') {
        setMfaRequired(true);
        setError('MFA verification required. Enter your 6-digit TOTP or recovery code.');
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.container}>
          <View style={styles.header}>
            <Text style={styles.brand}>NovaBank Mobile</Text>
            <Text style={styles.subtitle}>
              Simulated INR · Tokens stored exclusively in hardware-backed SecureStore
            </Text>
          </View>

          <View style={styles.card}>
            {error ? <Text style={styles.errorBox}>{error}</Text> : null}

            <View style={styles.field}>
              <Text style={styles.label}>Email</Text>
              <TextInput
                style={styles.input}
                autoCapitalize="none"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
                placeholder="aarav@novabank.test"
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Password</Text>
              <TextInput
                style={styles.input}
                secureTextEntry
                value={password}
                onChangeText={setPassword}
                placeholder="Enter password"
              />
            </View>

            {mfaRequired && (
              <View style={styles.mfaBox}>
                <Text style={styles.mfaTitle}>Multi-Factor Verification</Text>
                <TextInput
                  style={styles.input}
                  keyboardType="number-pad"
                  maxLength={6}
                  value={totpCode}
                  onChangeText={setTotpCode}
                  placeholder="6-digit TOTP code"
                />
                <TextInput
                  style={styles.input}
                  autoCapitalize="characters"
                  value={recoveryCode}
                  onChangeText={setRecoveryCode}
                  placeholder="Or single-use recovery code"
                />
              </View>
            )}

            <Pressable
              style={[styles.primaryBtn, (submitting || isOffline) && styles.disabledBtn]}
              disabled={submitting || isOffline}
              onPress={() => void handleLogin()}
            >
              <Text style={styles.primaryBtnText}>{submitting ? 'Signing in...' : 'Sign in'}</Text>
            </Pressable>

            <Pressable
              style={styles.demoBtn}
              onPress={() => {
                setEmail('aarav@novabank.test');
                setPassword('NovaBankDemo!2026');
              }}
            >
              <Text style={styles.demoBtnText}>Fill Demo Customer (Aarav)</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f6f8fb' },
  flex: { flex: 1 },
  container: { flexGrow: 1, justifyContent: 'center', padding: 20, gap: 20 },
  header: { gap: 6 },
  brand: { fontSize: 28, fontWeight: '800', color: '#0b1324' },
  subtitle: { fontSize: 13, color: '#52627a' },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#dde5f0',
    padding: 20,
    gap: 14,
  },
  field: { gap: 6 },
  label: { fontSize: 13, fontWeight: '600', color: '#0f172a' },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: '#ffffff',
    color: '#0f172a',
  },
  mfaBox: {
    gap: 10,
    backgroundColor: '#f1f5f9',
    borderRadius: 12,
    padding: 12,
  },
  mfaTitle: { fontSize: 13, fontWeight: '700', color: '#0f172a' },
  errorBox: {
    backgroundColor: '#fee2e2',
    color: '#991b1b',
    padding: 10,
    borderRadius: 8,
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  disabledBtn: { opacity: 0.5 },
  primaryBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
  demoBtn: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  demoBtnText: { color: '#334155', fontWeight: '600', fontSize: 13 },
});
