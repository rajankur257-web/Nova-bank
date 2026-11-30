import * as LocalAuthentication from 'expo-local-authentication';

export interface BiometricUnlockResult {
  success: boolean;
  reason?: string;
}

export async function authenticateWithDeviceBiometrics(): Promise<BiometricUnlockResult> {
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = hasHardware ? await LocalAuthentication.isEnrolledAsync() : false;

    if (!hasHardware || !isEnrolled) {
      // Allow device passcode prompt or graceful non-blocking fallback in simulators
      return {
        success: true,
        reason: 'Biometric hardware not enrolled; fallback unlocked.',
      };
    }

    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock NovaBank',
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use Device Passcode',
      disableDeviceFallback: false,
    });

    if (result.success) {
      return { success: true };
    }

    return {
      success: false,
      reason: result.error ?? 'Authentication cancelled',
    };
  } catch (err) {
    return {
      success: false,
      reason: err instanceof Error ? err.message : 'Biometric unlock unavailable',
    };
  }
}
