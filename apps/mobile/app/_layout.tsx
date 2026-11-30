import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  BiometricLockOverlay,
  PrivacyShield,
  SecurityStatusBanners,
} from '../src/components/SecurityOverlays';
import { MobileSessionProvider, useMobileSession } from '../src/lib/session-context';

function RootShell() {
  const { recordActivity } = useMobileSession();

  return (
    <View style={styles.root} onTouchStart={recordActivity}>
      <StatusBar style="auto" />
      <SecurityStatusBanners />
      <Stack screenOptions={{ headerShown: false }} />
      <BiometricLockOverlay />
      <PrivacyShield />
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <MobileSessionProvider>
        <RootShell />
      </MobileSessionProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#f6f8fb',
  },
});
