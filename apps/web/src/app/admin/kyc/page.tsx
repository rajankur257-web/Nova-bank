'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import { useState } from 'react';
import { AdminGuard } from '@/components/admin-guard';
import { AppShell } from '@/components/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiRequest } from '@/lib/api';

interface KycItem {
  id: string;
  email: string;
  fullName: string;
  kycDocumentType: string;
  kycSubmittedAt: string;
}

function KycRow({
  item,
  onApprove,
  onReject,
}: {
  item: KycItem;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium">{item.fullName}</p>
        <p className="text-sm text-[var(--muted-foreground)]">{item.email}</p>
        <div className="mt-1 flex flex-wrap gap-2">
          <Badge variant="outline">{item.kycDocumentType.replace(/_/g, ' ')}</Badge>
          <span className="text-xs text-[var(--muted-foreground)]">
            Submitted {new Date(item.kycSubmittedAt).toLocaleDateString()}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          size="sm"
          variant="outline"
          className="border-green-500 text-green-600 hover:bg-green-50 dark:hover:bg-green-900/20"
          onClick={() => onApprove(item.id)}
        >
          <CheckCircle2 className="mr-1 h-4 w-4" />
          Approve
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="border-red-400 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
          onClick={() => onReject(item.id)}
        >
          <XCircle className="mr-1 h-4 w-4" />
          Reject
        </Button>
      </div>
    </div>
  );
}

export default function AdminKycPage() {
  const qc = useQueryClient();
  const [rejectTarget, setRejectTarget] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const { data, isLoading } = useQuery<KycItem[]>({
    queryKey: ['admin', 'kyc', 'pending'],
    queryFn: () => apiRequest<KycItem[]>('/admin/kyc'),
    refetchInterval: 15_000,
  });

  const approveMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/admin/kyc/${id}/approve`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin'] }),
  });

  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/admin/kyc/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ rejectionReason: reason }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin'] });
      setRejectTarget(null);
      setRejectionReason('');
    },
  });

  return (
    <AdminGuard>
      <AppShell title="KYC Review">
        <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
          <div>
            <h1 className="text-2xl font-semibold">KYC Review Queue</h1>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              Approve or reject pending identity verification submissions.
            </p>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Clock className="h-5 w-5 text-amber-500" />
                Pending Submissions
              </CardTitle>
              <CardDescription>
                {data
                  ? `${data.length} submission${data.length !== 1 ? 's' : ''} awaiting review`
                  : '—'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isLoading && (
                <>
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-20 w-full" />
                </>
              )}
              {data?.length === 0 && (
                <div className="flex items-center gap-2 py-6 text-sm text-[var(--muted-foreground)]">
                  <CheckCircle2 className="h-4 w-4 text-green-500" />
                  No pending KYC submissions.
                </div>
              )}
              {data?.map((item) => (
                <KycRow
                  key={item.id}
                  item={item}
                  onApprove={(id) => approveMut.mutate(id)}
                  onReject={(id) => {
                    setRejectTarget(id);
                    setRejectionReason('');
                  }}
                />
              ))}
            </CardContent>
          </Card>
        </div>

        {/* Reject dialog */}
        <Dialog
          open={!!rejectTarget}
          onClose={() => setRejectTarget(null)}
          title="Reject KYC Submission"
          description="Provide a clear reason. This will be shown to the customer."
        >
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="reason">Rejection reason</Label>
              <Textarea
                id="reason"
                placeholder="e.g. Document image is blurry or unreadable."
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={rejectionReason.trim().length < 5 || rejectMut.isPending}
                onClick={() =>
                  rejectTarget &&
                  rejectMut.mutate({ id: rejectTarget, reason: rejectionReason.trim() })
                }
              >
                {rejectMut.isPending ? 'Rejecting…' : 'Confirm Reject'}
              </Button>
            </div>
          </div>
        </Dialog>
      </AppShell>
    </AdminGuard>
  );
}
