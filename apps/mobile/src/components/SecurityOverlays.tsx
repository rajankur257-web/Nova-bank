import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useMobileSession } from '../lib/session-context';

export function SecurityStatusBanners() {
  const { isOffline, deviceIntegrity } = useMobileSession();

  return (
    <View>
      {deviceIntegrity.compromised && (
        <View style={styles.warningBanner}>
          <Text style={styles.warningTitle}>Security Warning: Integrity Indicator</Text>
          <Text style={styles.warningText}>{deviceIntegrity.reasons.join(' · ')}</Text>
        </View>
      )}
      {isOffline && (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineTitle}>Offline — Read-Only Safe Mode</Text>
          <Text style={styles.offlineText}>
            Money transfers and card updates are disabled offline and are never queued.
          </Text>
        </View>
      )}
    </View>
  );
}

export function BiometricLockOverlay() {
  const { user, isLocked, lockError, unlockSession, signOut } = useMobileSession();
  if (!user || !isLocked) return null;

  return (
    <View style={styles.lockOverlay}>
      <View style={styles.lockCard}>
        <Text style={styles.lockTitle}>NovaBank Locked</Text>
        <Text style={styles.lockSubtitle}>
          Authenticate with biometrics or your device passcode to continue as {user.email}.
        </Text>
        {lockError ? <Text style={styles.errorText}>{lockError}</Text> : null}
        <Pressable style={styles.primaryButton} onPress={() => void unlockSession()}>
          <Text style={styles.primaryButtonText}>Unlock with Biometrics</Text>
        </Pressable>
        <Pressable style={styles.secondaryButton} onPress={() => void signOut()}>
          <Text style={styles.secondaryButtonText}>Sign out</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function PrivacyShield() {
  const { isPrivacyShieldVisible } = useMobileSession();
  if (!isPrivacyShieldVisible) return null;

  return (
    <View style={styles.privacyShield}>
      <Text style={styles.privacyBrand}>NovaBank</Text>
      <Text style={styles.privacyCaption}>Balances hidden while app is inactive</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  warningBanner: {
    backgroundColor: '#fef3c7',
    borderBottomWidth: 1,
    borderColor: '#f59e0b',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  warningTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400e',
  },
  warningText: {
    fontSize: 11,
    color: '#78350f',
    marginTop: 2,
  },
  offlineBanner: {
    backgroundColor: '#fee2e2',
    borderBottomWidth: 1,
    borderColor: '#ef4444',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  offlineTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#991b1b',
  },
  offlineText: {
    fontSize: 11,
    color: '#7f1d1d',
    marginTop: 2,
  },
  lockOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#060b16',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    zIndex: 40,
  },
  lockCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#0c1426',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1e2d48',
    padding: 24,
    gap: 14,
  },
  lockTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#f8fafc',
  },
  lockSubtitle: {
    fontSize: 14,
    color: '#94a3b8',
    lineHeight: 20,
  },
  errorText: {
    fontSize: 13,
    color: '#f87171',
  },
  primaryButton: {
    backgroundColor: '#10b981',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#03150e',
    fontWeight: '700',
    fontSize: 15,
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#cbd5e1',
    fontWeight: '600',
    fontSize: 14,
  },
  privacyShield: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#020617',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 50,
  },
  privacyBrand: {
    fontSize: 28,
    fontWeight: '800',
    color: '#34d399',
  },
  privacyCaption: {
    marginTop: 8,
    fontSize: 13,
    color: '#94a3b8',
  },
});
