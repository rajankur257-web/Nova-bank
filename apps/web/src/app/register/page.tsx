'use client';

import { Landmark, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AuthSplitLayout } from '@/components/auth-split-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiRequest } from '@/lib/api';
import { useAuth, type UserProfile } from '@/lib/auth-context';

interface RegisterResponse {
  user: UserProfile;
  accessToken: string;
  refreshToken: string;
}

export default function RegisterPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (fullName.trim().length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (password.length < 12) {
      setError('Password must be at least 12 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<RegisterResponse>('/auth/register', {
        method: 'POST',
        skipAuth: true,
        body: {
          fullName: fullName.trim(),
          email: email.trim(),
          password,
        },
      });
      setSession(data.user, data.accessToken, data.refreshToken);
      router.push('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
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
          <CardTitle className="text-2xl">Open your NovaBank account</CardTitle>
          <CardDescription>
            Get started with instant INR accounts, virtual cards, and real-time spending insights.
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
              <Label htmlFor="reg-name">Full name</Label>
              <Input
                id="reg-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Kiran Nair"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-email">Email address</Label>
              <Input
                id="reg-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="kiran@novabank.test"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-password">Password (minimum 12 characters)</Label>
              <Input
                id="reg-password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Choose a strong passphrase"
              />
            </div>

            <Button type="submit" className="w-full" disabled={submitting}>
              <UserPlus className="h-4 w-4" />
              {submitting ? 'Creating account...' : 'Create account'}
            </Button>

            <p className="text-center text-sm text-[var(--muted-foreground)]">
              Already registered?{' '}
              <Link href="/login" className="font-medium text-[var(--foreground)] underline">
                Sign in
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </AuthSplitLayout>
  );
}
