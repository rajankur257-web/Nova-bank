import Constants from 'expo-constants';
import { Linking, Platform } from 'react-native';

export interface DeviceIntegrityReport {
  compromised: boolean;
  reasons: string[];
}

/**
 * Performs non-blocking jailbreak / root / tamper indicator checks at launch.
 */
export async function checkDeviceIntegrity(): Promise<DeviceIntegrityReport> {
  const reasons: string[] = [];

  try {
    if (Platform.OS === 'ios') {
      const suspiciousSchemes = ['cydia://', 'sileo://', 'zbra://'];
      for (const scheme of suspiciousSchemes) {
        try {
          const canOpen = await Linking.canOpenURL(scheme);
          if (canOpen) {
            reasons.push(`Jailbreak package manager URL handler detected (${scheme})`);
          }
        } catch {
          // Ignore scheme query restrictions cleanly
        }
      }
    }

    if (Platform.OS === 'android') {
      const fingerprint = String(
        (Constants.platform?.android as Record<string, unknown> | undefined)?.fingerprint ?? '',
      );
      if (fingerprint.includes('test-keys')) {
        reasons.push('Android build signed with test-keys (potential custom/rooted ROM)');
      }
    }

    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      reasons.push('Development debugger runtime active');
    }
  } catch {
    // Never crash startup on environment inspection errors
  }

  return {
    compromised: reasons.length > 0,
    reasons,
  };
}
