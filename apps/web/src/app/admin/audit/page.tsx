'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Filter, Hash } from 'lucide-react';
import { useState } from 'react';
import { AdminGuard } from '@/components/admin-guard';
import { AppShell } from '@/components/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api';

interface AuditItem {
  id: string;
  sequence: number;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

interface AuditResponse {
  total: number;
  page: number;
  pageSize: number;
  entries: AuditItem[];
}

export default function AdminAuditPage() {
  const [page, setPage] = useState(1);
  const [actionFilter, setActionFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');

  const queryParams = new URLSearchParams({
    page: String(page),
    pageSize: '25',
    ...(actionFilter ? { action: actionFilter } : {}),
    ...(entityFilter ? { entityType: entityFilter } : {}),
  }).toString();

  const { data, isLoading, isPlaceholderData } = useQuery<AuditResponse>({
    queryKey: ['admin', 'audit', page, actionFilter, entityFilter],
    queryFn: () => apiRequest<AuditResponse>(`/admin/audit?${queryParams}`),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <AdminGuard>
      <AppShell title="Audit Trail">
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
          <div>
            <h1 className="text-2xl font-semibold">Audit Log</h1>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              Append-only, cryptographic hash-chained audit trail of all sensitive operations.
            </p>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Filter className="h-4 w-4" /> Filters
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="action-filter">Action</Label>
                  <Input
                    id="action-filter"
                    placeholder="e.g. transfer, kyc, auth"
                    value={actionFilter}
                    onChange={(e) => {
                      setActionFilter(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="entity-filter">Entity Type</Label>
                  <Input
                    id="entity-filter"
                    placeholder="e.g. transfer, user, account"
                    value={entityFilter}
                    onChange={(e) => {
                      setEntityFilter(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Hash className="h-5 w-5 text-[var(--primary)]" />
                Audit Trail
              </CardTitle>
              <CardDescription>
                {data ? `${data.total} recorded events` : 'Loading audit entries…'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {isLoading && !data && (
                <div className="space-y-3">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <Skeleton key={i} className="h-16 w-full" />
                  ))}
                </div>
              )}

              {data?.entries.length === 0 && (
                <div className="flex items-center gap-2 py-8 text-sm text-[var(--muted-foreground)]">
                  <CheckCircle2 className="h-4 w-4 text-green-500" />
                  No audit entries found matching the filter criteria.
                </div>
              )}

              <div className="space-y-3">
                {data?.entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-col gap-2 rounded-lg border p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">#{entry.sequence}</Badge>
                        <span className="font-semibold">{entry.action}</span>
                        <Badge variant="secondary">{entry.actorRole}</Badge>
                      </div>
                      <div className="text-xs text-[var(--muted-foreground)] flex flex-wrap gap-x-4 gap-y-1">
                        <span>
                          Entity:{' '}
                          <strong className="text-[var(--foreground)]">{entry.entityType}</strong> (
                          {entry.entityId.slice(0, 8)}…)
                        </span>
                        {entry.actorUserId && (
                          <span>Actor ID: {entry.actorUserId.slice(0, 8)}…</span>
                        )}
                        <span>{new Date(entry.createdAt).toLocaleString()}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--muted-foreground)]">
                        <span title={`prevHash: ${entry.prevHash}`}>
                          prev:{' '}
                          {entry.prevHash === 'GENESIS'
                            ? 'GENESIS'
                            : `${entry.prevHash.slice(0, 8)}…`}
                        </span>
                        <span>→</span>
                        <span
                          className="text-[var(--foreground)]"
                          title={`entryHash: ${entry.entryHash}`}
                        >
                          hash: {entry.entryHash.slice(0, 12)}…
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between border-t pt-4">
                  <div className="text-xs text-[var(--muted-foreground)]">
                    Page {data?.page} of {totalPages}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page <= 1 || isPlaceholderData}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page >= totalPages || isPlaceholderData}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next <ArrowRight className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </AppShell>
    </AdminGuard>
  );
}
