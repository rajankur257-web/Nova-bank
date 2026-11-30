'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send, Trash2, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app-shell';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

interface PayeeItem {
  id: string;
  name: string;
  accountNumber: string;
  ifscCode: string;
  destinationAccountId: string | null;
  coolingUntil: string;
  coolingActive: boolean;
}

export default function PayeesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('NOVA0000001');
  const [error, setError] = useState<string | null>(null);

  const payeesQuery = useQuery({
    queryKey: ['payees'],
    queryFn: () => apiRequest<{ items: PayeeItem[] }>('/payees'),
    enabled: Boolean(user),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<PayeeItem>('/payees', {
        method: 'POST',
        body: {
          name: name.trim(),
          accountNumber: accountNumber.trim(),
          ifscCode: ifscCode.trim().toUpperCase(),
        },
      }),
    onSuccess: async () => {
      setName('');
      setAccountNumber('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['payees'] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to add payee');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/payees/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['payees'] });
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    createMutation.mutate();
  }

  return (
    <AppShell title="Payees">
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-[var(--accent)]" />
              Add Payee
            </CardTitle>
            <CardDescription>
              New payees have a 30-minute cooling-off period capping transfers to ₹1,000.00.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <Alert variant="destructive" role="alert">
                  {error}
                </Alert>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="payee-name">Payee Name</Label>
                <Input
                  id="payee-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Diya Patel"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="payee-account">Account Number (10–16 digits)</Label>
                <Input
                  id="payee-account"
                  required
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="400010000027"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="payee-ifsc">IFSC Code</Label>
                <Input
                  id="payee-ifsc"
                  required
                  value={ifscCode}
                  onChange={(e) => setIfscCode(e.target.value)}
                  placeholder="NOVA0000001"
                />
              </div>
              <Button type="submit" className="w-full" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Adding...' : 'Save Payee'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Saved Recipients</CardTitle>
            <CardDescription>Manage trusted payees and initiate transfers.</CardDescription>
          </CardHeader>
          <CardContent>
            {payeesQuery.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : (payeesQuery.data?.items ?? []).length === 0 ? (
              <p className="py-8 text-center text-sm text-[var(--muted-foreground)]">
                No payees registered yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {(payeesQuery.data?.items ?? []).map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div>
                      <div className="flex items-center gap-2 font-semibold">
                        <span>{p.name}</span>
                        {p.coolingActive ? (
                          <Badge variant="warning">Cooling active</Badge>
                        ) : (
                          <Badge variant="success">Verified</Badge>
                        )}
                      </div>
                      <div className="font-mono text-xs text-[var(--muted-foreground)]">
                        {p.accountNumber} · {p.ifscCode}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {p.destinationAccountId && (
                        <Link href={`/send?payeeId=${p.id}`}>
                          <Button size="sm" variant="outline">
                            <Send className="h-3.5 w-3.5" />
                            Send
                          </Button>
                        </Link>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete payee ${p.name}`}
                        onClick={() => deleteMutation.mutate(p.id)}
                      >
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
