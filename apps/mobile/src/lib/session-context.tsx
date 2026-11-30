import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { mobileApi } from './api-client';
import { authenticateWithDeviceBiometrics } from './biometrics';
import { checkDeviceIntegrity, type DeviceIntegrityReport } from './device-integrity';
import { tokenVault } from './secure-tokens';

export const INACTIVITY_TIMEOUT_MS = 60_000;
export const BACKGROUND_LOCK_GRACE_MS = 10_000;

export interface MobileUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  kycStatus: 'unverified' | 'pending' | 'approved' | 'rejected';
  mfaEnabled: boolean;
}

interface SessionContextValue {
  user: MobileUser | null;
  loading: boolean;
  isLocked: boolean;
  isPrivacyShieldVisible: boolean;
  isOffline: boolean;
  deviceIntegrity: DeviceIntegrityReport;
  lockError: string | null;
  establishSession: (user: MobileUser, accessToken: string, refreshToken: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  unlockSession: () => Promise<boolean>;
  lockSession: () => void;
  recordActivity: () => void;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function MobileSessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MobileUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [isPrivacyShieldVisible, setIsPrivacyShieldVisible] = useState(false);
  const [isOffline, setIsOffline] = useState(mobileApi.isOffline());
  const [lockError, setLockError] = useState<string | null>(null);
  const [deviceIntegrity, setDeviceIntegrity] = useState<DeviceIntegrityReport>({
    compromised: false,
    reasons: [],
  });

  const lastActivityRef = useRef<number>(Date.now());
  const backgroundedAtRef = useRef<number | null>(null);

  const recordActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  const refreshProfile = useCallback(async () => {
    const { accessToken } = await tokenVault.getTokens();
    if (!accessToken) {
      setUser(null);
      setIsLocked(false);
      setLoading(false);
      return;
    }

    try {
      const profile = await mobileApi.request<MobileUser>('/me');
      setUser(profile);
      setIsLocked(true); // Require biometric unlock on cold launch when session exists
    } catch {
      setUser(null);
      setIsLocked(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkDeviceIntegrity().then(setDeviceIntegrity);
    void mobileApi.checkConnectivity();
    void refreshProfile();

    const unsubOffline = mobileApi.onOfflineChange(setIsOffline);
    const unsubExpired = mobileApi.onSessionExpired(() => {
      setUser(null);
      setIsLocked(false);
    });
    return () => {
      unsubOffline();
      unsubExpired();
    };
  }, [refreshProfile]);

  // Monitor AppState for background Privacy Screen + auto-lock
  useEffect(() => {
    const handleAppState = (nextState: AppStateStatus) => {
      if (nextState === 'background' || nextState === 'inactive') {
        setIsPrivacyShieldVisible(true);
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
        return;
      }

      if (nextState === 'active') {
        setIsPrivacyShieldVisible(false);
        const awayMs =
          backgroundedAtRef.current !== null ? Date.now() - backgroundedAtRef.current : 0;
        backgroundedAtRef.current = null;
        if (user && awayMs >= BACKGROUND_LOCK_GRACE_MS) {
          setIsLocked(true);
        }
        void mobileApi.checkConnectivity();
      }
    };

    const subscription = AppState.addEventListener('change', handleAppState);
    return () => subscription.remove();
  }, [user]);

  // Periodic inactivity auto-lock check
  useEffect(() => {
    if (!user || isLocked) return;
    const interval = setInterval(() => {
      if (Date.now() - lastActivityRef.current >= INACTIVITY_TIMEOUT_MS) {
        setIsLocked(true);
      }
    }, 5_000);
    return () => clearInterval(interval);
  }, [user, isLocked]);

  const establishSession = useCallback(
    async (nextUser: MobileUser, accessToken: string, refreshToken: string) => {
      await tokenVault.saveTokens({ accessToken, refreshToken });
      lastActivityRef.current = Date.now();
      setUser(nextUser);
      setIsLocked(false);
      setLockError(null);
      setLoading(false);
    },
    [],
  );

  const unlockSession = useCallback(async () => {
    setLockError(null);
    const auth = await authenticateWithDeviceBiometrics();
    if (auth.success) {
      lastActivityRef.current = Date.now();
      setIsLocked(false);
      return true;
    }
    setLockError(auth.reason ?? 'Biometric verification failed');
    return false;
  }, []);

  const lockSession = useCallback(() => {
    if (user) setIsLocked(true);
  }, [user]);

  const signOut = useCallback(async () => {
    const { refreshToken } = await tokenVault.getTokens();
    try {
      await mobileApi.request('/auth/logout', {
        method: 'POST',
        body: refreshToken ? { refreshToken } : {},
        retryOnUnauthorized: false,
      });
    } catch {
      // Clear local tokens regardless
    } finally {
      await tokenVault.clearTokens();
      setUser(null);
      setIsLocked(false);
    }
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      user,
      loading,
      isLocked,
      isPrivacyShieldVisible,
      isOffline,
      deviceIntegrity,
      lockError,
      establishSession,
      refreshProfile,
      unlockSession,
      lockSession,
      recordActivity,
      signOut,
    }),
    [
      user,
      loading,
      isLocked,
      isPrivacyShieldVisible,
      isOffline,
      deviceIntegrity,
      lockError,
      establishSession,
      refreshProfile,
      unlockSession,
      lockSession,
      recordActivity,
      signOut,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useMobileSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useMobileSession must be used within MobileSessionProvider');
  return ctx;
}
