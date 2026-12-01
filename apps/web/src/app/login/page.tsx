'use client';

import { Landmark, Lock, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AuthSplitLayout } from '@/components/auth-split-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiClientError, apiRequest } from '@/lib/api';
import { useAuth, type UserProfile } from '@/lib/auth-context';

interface LoginResponse {
  user: UserProfile;
  accessToken: string;
  refreshToken: string;
  newDeviceDetected?: boolean;
}

export default function LoginPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [mfaPrompted, setMfaPrompted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const data = await apiRequest<LoginResponse>('/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: {
          email: email.trim(),
          password,
          ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
          ...(recoveryCode.trim() ? { recoveryCode: recoveryCode.trim() } : {}),
        },
      });
      setSession(data.user, data.accessToken, data.refreshToken);
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem('novabank:justLoggedIn', '1');
      }
      router.push('/dashboard');
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'MFA_REQUIRED') {
        setMfaPrompted(true);
        setError(
          'Multi-factor authentication is enabled. Enter your 6-digit TOTP or recovery code.',
        );
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to sign in');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthSplitLayout>
      <Card className="w-full max-w-md shadow-lg">
        <CardHeader>
          <Link href="/" className="mb-2 flex items-center gap-2 text-sm font-semibold lg:hidden">
            <Landmark className="h-4 w-4 text-[var(--accent)]" />
            NovaBank
          </Link>
          <CardTitle className="text-2xl">Welcome back</CardTitle>
          <CardDescription>
            Sign in to access your NovaBank accounts, cards, and transfers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error && (
              <Alert variant="destructive" role="alert">
                {error}
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email address</Label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="aarav@novabank.test"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-password">Password</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
              />
            </div>

            {mfaPrompted && (
              <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--muted)] p-3">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <ShieldAlert className="h-4 w-4 text-[var(--accent)]" />
                  Two-Factor Verification Required
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="login-totp">6-digit authenticator code</Label>
                  <Input
                    id="login-totp"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="login-recovery">Or single-use recovery code</Label>
                  <Input
                    id="login-recovery"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    placeholder="XXXX-XXXX-XXXX"
                  />
                </div>
              </div>
            )}

            <Button type="submit" className="w-full" disabled={submitting}>
              <Lock className="h-4 w-4" />
              {submitting ? 'Signing in...' : 'Sign in'}
            </Button>

            <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--muted)]/40 px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--muted-foreground)]">
                  Test profile:{' '}
                  <span className="font-medium text-[var(--foreground)]">aarav@novabank.test</span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEmail('aarav@novabank.test');
                    setPassword('NovaBankDemo!2026');
                  }}
                >
                  Fill demo
                </Button>
              </div>
            </div>

            <p className="text-center text-sm text-[var(--muted-foreground)]">
              New to NovaBank?{' '}
              <Link href="/register" className="font-medium text-[var(--foreground)] underline">
                Open an account
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </AuthSplitLayout>
  );
}
