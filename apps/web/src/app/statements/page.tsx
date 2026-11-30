'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { maskAccountNumber } from '@/lib/money-ui';

interface AccountItem {
  id: string;
  type: string;
  accountNumber: string;
}

export default function StatementsPage() {
  const { user } = useAuth();
  const [accountId, setAccountId] = useState('');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => apiRequest<{ accounts: AccountItem[] }>('/accounts'),
    enabled: Boolean(user),
  });

  const accounts = accountsQuery.data?.accounts ?? [];
  useEffect(() => {
    if (!accountId && accounts[0]) setAccountId(accounts[0].id);
  }, [accounts, accountId]);

  const enqueueMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ queued: boolean; month: string }>(
        `/accounts/${accountId}/statements/${month}/generate`,
        { method: 'POST' },
      ),
    onSuccess: (data) => {
      setError(null);
      setStatusMessage(`PDF generation queued for ${data.month}. Click Download PDF below.`);
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to queue statement'),
  });

  async function handleDownload() {
    if (!accountId) return;
    setError(null);
    setDownloading(true);
    try {
      const { blob, fileName } = await apiDownloadBlob(
        `/accounts/${accountId}/statements/${month}`,
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setStatusMessage(`Downloaded ${fileName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download statement PDF');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <AppShell title="Monthly PDF Statements">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-[var(--accent)]" />
            Generate & Download Statement
          </CardTitle>
          <CardDescription>
            Server-rendered PDF statements verified against the double-entry ledger.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {statusMessage && <Alert variant="success">{statusMessage}</Alert>}
          {error && (
            <Alert variant="destructive" role="alert">
              {error}
            </Alert>
          )}

          {accountsQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="stmt-account">Account</Label>
                  <Select
                    id="stmt-account"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.type.toUpperCase()} {maskAccountNumber(acc.accountNumber)}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="stmt-month">Statement Month</Label>
                  <Input
                    id="stmt-month"
                    type="month"
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <Button
                  variant="outline"
                  disabled={!accountId || enqueueMutation.isPending}
                  onClick={() => enqueueMutation.mutate()}
                >
                  {enqueueMutation.isPending ? 'Queuing job...' : 'Generate via Worker'}
                </Button>
                <Button
                  variant="accent"
                  disabled={!accountId || downloading}
                  onClick={() => void handleDownload()}
                >
                  <Download className="h-4 w-4" />
                  {downloading ? 'Downloading...' : 'Download PDF Statement'}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}
