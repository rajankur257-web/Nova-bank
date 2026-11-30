'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, KeyRound, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

interface MfaSetupResponse {
  otpauthUrl: string;
  secretBase32: string;
  recoveryCodes: string[];
}

interface KycStatusResponse {
  kycStatus: 'unverified' | 'pending' | 'approved' | 'rejected';
  docType: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export default function SecuritySettingsPage() {
  const { user, refreshProfile } = useAuth();
  const queryClient = useQueryClient();

  const [mfaSetup, setMfaSetup] = useState<MfaSetupResponse | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [mfaMessage, setMfaMessage] = useState<string | null>(null);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const [docType, setDocType] = useState<'pan' | 'passport' | 'aadhaar_last4'>('pan');
  const [documentNumber, setDocumentNumber] = useState('');
  const [kycMessage, setKycMessage] = useState<string | null>(null);
  const [kycError, setKycError] = useState<string | null>(null);

  const kycQuery = useQuery({
    queryKey: ['kyc-status'],
    queryFn: () => apiRequest<KycStatusResponse>('/kyc/status'),
    enabled: Boolean(user),
  });

  const setupMfaMutation = useMutation({
    mutationFn: () => apiRequest<MfaSetupResponse>('/auth/mfa/setup', { method: 'POST' }),
    onSuccess: (data) => {
      setMfaSetup(data);
      setMfaError(null);
      setMfaMessage('TOTP secret generated. Scan or enter the secret in your authenticator app.');
    },
    onError: (err) => {
      setMfaError(err instanceof Error ? err.message : 'Unable to initialize MFA setup');
    },
  });

  const verifyMfaMutation = useMutation({
    mutationFn: (code: string) =>
      apiRequest<{ mfaEnabled: boolean }>('/auth/mfa/verify', {
        method: 'POST',
        body: { code },
      }),
    onSuccess: async () => {
      setMfaMessage('Two-factor authentication is now active on your account.');
      setMfaError(null);
      setTotpCode('');
      await refreshProfile();
    },
    onError: (err) => {
      setMfaError(err instanceof Error ? err.message : 'Verification failed');
    },
  });

  const submitKycMutation = useMutation({
    mutationFn: () =>
      apiRequest('/kyc/submit', {
        method: 'POST',
        body: { docType, documentNumber: documentNumber.trim() },
      }),
    onSuccess: async () => {
      setKycMessage('Simulated KYC details encrypted and submitted for compliance review.');
      setKycError(null);
      setDocumentNumber('');
      await queryClient.invalidateQueries({ queryKey: ['kyc-status'] });
      await refreshProfile();
    },
    onError: (err) => {
      setKycError(err instanceof Error ? err.message : 'Failed to submit KYC');
    },
  });

  function handleVerifyMfa(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(totpCode.trim())) {
      setMfaError('Enter a valid 6-digit TOTP code.');
      return;
    }
    verifyMfaMutation.mutate(totpCode.trim());
  }

  function handleSubmitKyc(e: FormEvent) {
    e.preventDefault();
    if (documentNumber.trim().length < 4) {
      setKycError('Enter a simulated document identifier (at least 4 characters).');
      return;
    }
    submitKycMutation.mutate();
  }

  return (
    <AppShell title="Security, MFA & KYC">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[var(--accent)]" />
                TOTP Multi-Factor Authentication
              </CardTitle>
              <Badge variant={user?.mfaEnabled ? 'success' : 'warning'}>
                {user?.mfaEnabled ? 'Enabled' : 'Not Enabled'}
              </Badge>
            </div>
            <CardDescription>
              Protect logins and high-value transfers with an authenticator app and single-use
              recovery codes.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {mfaMessage && <Alert variant="success">{mfaMessage}</Alert>}
            {mfaError && (
              <Alert variant="destructive" role="alert">
                {mfaError}
              </Alert>
            )}

            <Button
              variant="outline"
              onClick={() => setupMfaMutation.mutate()}
              disabled={setupMfaMutation.isPending}
            >
              {setupMfaMutation.isPending
                ? 'Generating secret...'
                : user?.mfaEnabled
                  ? 'Rotate TOTP Secret'
                  : 'Generate MFA Secret & Recovery Codes'}
            </Button>

            {mfaSetup && (
              <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--muted)] p-4 text-sm">
                <div>
                  <div className="text-xs font-semibold uppercase text-[var(--muted-foreground)]">
                    Base32 Secret Key
                  </div>
                  <code className="mt-1 block break-all rounded bg-[var(--card)] p-2 text-xs">
                    {mfaSetup.secretBase32}
                  </code>
                </div>

                <div>
                  <div className="text-xs font-semibold uppercase text-[var(--muted-foreground)]">
                    Authenticator URI
                  </div>
                  <code className="mt-1 block break-all rounded bg-[var(--card)] p-2 text-xs">
                    {mfaSetup.otpauthUrl}
                  </code>
                </div>

                <div>
                  <div className="text-xs font-semibold uppercase text-[var(--muted-foreground)]">
                    Single-Use Recovery Codes (save offline)
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {mfaSetup.recoveryCodes.map((code) => (
                      <code
                        key={code}
                        className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-center text-xs"
                      >
                        {code}
                      </code>
                    ))}
                  </div>
                </div>

                <form
                  onSubmit={handleVerifyMfa}
                  className="space-y-3 border-t border-[var(--border)] pt-3"
                >
                  <Label htmlFor="mfa-verify-code">Verify 6-digit code to activate</Label>
                  <div className="flex gap-2">
                    <Input
                      id="mfa-verify-code"
                      inputMode="numeric"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456"
                    />
                    <Button type="submit" disabled={verifyMfaMutation.isPending}>
                      <CheckCircle2 className="h-4 w-4" />
                      Verify
                    </Button>
                  </div>
                </form>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
                Simulated KYC Verification
              </CardTitle>
              <Badge variant={kycQuery.data?.kycStatus === 'approved' ? 'success' : 'warning'}>
                {kycQuery.data?.kycStatus ?? user?.kycStatus ?? 'unverified'}
              </Badge>
            </div>
            <CardDescription>
              Simulated only — never enter real identity numbers. Document numbers are encrypted
              with AES-256-GCM at rest.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {kycMessage && <Alert variant="success">{kycMessage}</Alert>}
            {kycError && (
              <Alert variant="destructive" role="alert">
                {kycError}
              </Alert>
            )}

            {kycQuery.data?.rejectionReason && (
              <Alert variant="warning">Rejection reason: {kycQuery.data.rejectionReason}</Alert>
            )}

            <form onSubmit={handleSubmitKyc} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="kyc-doc-type">Simulated Document Type</Label>
                <Select
                  id="kyc-doc-type"
                  value={docType}
                  onChange={(e) =>
                    setDocType(e.target.value as 'pan' | 'passport' | 'aadhaar_last4')
                  }
                >
                  <option value="pan">Simulated PAN</option>
                  <option value="passport">Simulated Passport</option>
                  <option value="aadhaar_last4">Simulated Aadhaar Last 4</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="kyc-doc-number">Test Document Number</Label>
                <Input
                  id="kyc-doc-number"
                  value={documentNumber}
                  onChange={(e) => setDocumentNumber(e.target.value)}
                  placeholder="SIMPAN1234A"
                />
              </div>

              <Button
                type="submit"
                disabled={submitKycMutation.isPending || kycQuery.data?.kycStatus === 'approved'}
              >
                {kycQuery.data?.kycStatus === 'approved'
                  ? 'KYC Approved'
                  : submitKycMutation.isPending
                    ? 'Encrypting & submitting...'
                    : 'Submit Simulated KYC'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
