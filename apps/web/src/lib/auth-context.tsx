'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  apiRequest,
  clearStoredTokens,
  getStoredTokens,
  onSessionExpired,
  setStoredTokens,
} from './api';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'customer' | 'support' | 'compliance' | 'admin';
  kycStatus: 'unverified' | 'pending' | 'approved' | 'rejected';
  mfaEnabled: boolean;
  createdAt?: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  setSession: (user: UserProfile, accessToken: string, refreshToken: string) => void;
  refreshProfile: () => Promise<UserProfile | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);

  const refreshProfile = useCallback(async () => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setUser(null);
      setLoading(false);
      return null;
    }

    try {
      const profile = await apiRequest<UserProfile>('/me');
      setUser(profile);
      setSessionExpired(false);
      return profile;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProfile();
    return onSessionExpired(() => {
      setUser(null);
      setSessionExpired(true);
    });
  }, [refreshProfile]);

  const setSession = useCallback(
    (nextUser: UserProfile, accessToken: string, refreshToken: string) => {
      setStoredTokens(accessToken, refreshToken);
      setUser(nextUser);
      setSessionExpired(false);
      setLoading(false);
    },
    [],
  );

  const logout = useCallback(async () => {
    const { refreshToken } = getStoredTokens();
    try {
      if (getStoredTokens().accessToken) {
        await apiRequest('/auth/logout', {
          method: 'POST',
          body: refreshToken ? { refreshToken } : {},
          retryOnUnauthorized: false,
        });
      }
    } catch {
      // Clear local session regardless of server logout response
    } finally {
      clearStoredTokens();
      setUser(null);
      setSessionExpired(false);
    }
  }, []);

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      sessionExpired,
      clearSessionExpired,
      setSession,
      refreshProfile,
      logout,
    }),
    [user, loading, sessionExpired, clearSessionExpired, setSession, refreshProfile, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
