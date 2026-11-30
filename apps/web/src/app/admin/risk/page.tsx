'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { AdminGuard } from '@/components/admin-guard';
import { AppShell } from '@/components/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiRequest } from '@/lib/api';
import { formatPaise } from '@/lib/money-ui';

interface RiskAlert {
  id: string;
  type: string;
  status: 'open' | 'resolved' | 'dismissed';
  severity: 'low' | 'medium' | 'high' | 'critical';
  riskScore: number;
  riskReasons: string[];
  riskDecision: string;
  transferId: string | null;
  amountPaise: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedNote: string | null;
}

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'destructive',
  high: 'destructive',
  medium: 'secondary',
  low: 'outline',
};

function AlertRow({ alert, onResolve }: { alert: RiskAlert; onResolve: (id: string) => void }) {
  return (
    <div className="rounded-lg border p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{alert.type.replace(/_/g, ' ')}</span>
            <Badge
              variant={
                (SEVERITY_COLORS[alert.severity] ?? 'outline') as
                  'destructive' | 'secondary' | 'outline'
              }
            >
              {alert.severity.toUpperCase()}
            </Badge>
            <Badge variant={alert.status === 'open' ? 'outline' : 'secondary'}>
              {alert.status}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Decision: <span className="font-medium">{alert.riskDecision}</span> · Score:{' '}
            {alert.riskScore}
            {alert.amountPaise && ` · Amount: ${formatPaise(BigInt(alert.amountPaise))}`}
          </p>
          {alert.riskReasons.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-xs text-[var(--muted-foreground)]">
              {alert.riskReasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            Raised {new Date(alert.createdAt).toLocaleString()}
          </p>
          {alert.resolvedNote && (
            <p className="mt-1 rounded bg-[var(--muted)] px-2 py-1 text-xs">
              Resolved: {alert.resolvedNote}
            </p>
          )}
        </div>
        {alert.status === 'open' && (
          <Button size="sm" variant="outline" onClick={() => onResolve(alert.id)}>
            Resolve
          </Button>
        )}
      </div>
    </div>
  );
}

export default function AdminRiskPage() {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<'open' | 'resolved' | 'dismissed' | ''>('open');
  const [resolveTarget, setResolveTarget] = useState<string | null>(null);
  const [decision, setDecision] = useState<'approve' | 'reject'>('approve');
  const [note, setNote] = useState('');

  const { data, isLoading } = useQuery<RiskAlert[]>({
    queryKey: ['admin', 'alerts', statusFilter],
    queryFn: () =>
      apiRequest<RiskAlert[]>(`/admin/alerts${statusFilter ? `?status=${statusFilter}` : ''}`),
    refetchInterval: 15_000,
  });

  const resolveMut = useMutation({
    mutationFn: ({ id, d, n }: { id: string; d: string; n: string }) =>
      apiRequest(`/admin/alerts/${id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ decision: d, note: n }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin'] });
      setResolveTarget(null);
      setNote('');
    },
  });

  return (
    <AdminGuard>
      <AppShell title="Risk Alerts">
        <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
          <div>
            <h1 className="text-2xl font-semibold">Risk Alerts</h1>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              Review and resolve held transfers flagged by the risk engine.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Label htmlFor="status-filter" className="shrink-0">
              Filter by status
            </Label>
            <Select
              id="status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            >
              <option value="">All</option>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              <option value="dismissed">Dismissed</option>
            </Select>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-red-500" />
                Alerts
              </CardTitle>
              <CardDescription>
                {data ? `${data.length} alert${data.length !== 1 ? 's' : ''}` : '—'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isLoading && (
                <>
                  <Skeleton className="h-24 w-full" />
                  <Skeleton className="h-24 w-full" />
                </>
              )}
              {data?.length === 0 && (
                <div className="flex items-center gap-2 py-6 text-sm text-[var(--muted-foreground)]">
                  <CheckCircle2 className="h-4 w-4 text-green-500" />
                  No alerts found.
                </div>
              )}
              {data?.map((alert) => (
                <AlertRow
                  key={alert.id}
                  alert={alert}
                  onResolve={(id) => {
                    setResolveTarget(id);
                    setDecision('approve');
                    setNote('');
                  }}
                />
              ))}
            </CardContent>
          </Card>
        </div>

        {/* Resolve dialog */}
        <Dialog
          open={!!resolveTarget}
          onClose={() => setResolveTarget(null)}
          title="Resolve Alert"
          description="Approve the transfer (release hold) or reject it (block permanently)."
        >
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="decision-select">Decision</Label>
              <Select
                id="decision-select"
                value={decision}
                onChange={(e) => setDecision(e.target.value as 'approve' | 'reject')}
              >
                <option value="approve">Approve — release hold</option>
                <option value="reject">Reject — block transfer</option>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="resolve-note">Resolution note (min 5 chars)</Label>
              <Textarea
                id="resolve-note"
                placeholder="Explain your decision…"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setResolveTarget(null)}>
                Cancel
              </Button>
              <Button
                disabled={note.trim().length < 5 || resolveMut.isPending}
                onClick={() =>
                  resolveTarget &&
                  resolveMut.mutate({ id: resolveTarget, d: decision, n: note.trim() })
                }
              >
                {resolveMut.isPending ? 'Saving…' : 'Confirm'}
              </Button>
            </div>
          </div>
        </Dialog>
      </AppShell>
    </AdminGuard>
  );
}
