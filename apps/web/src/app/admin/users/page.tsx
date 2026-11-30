'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Lock, ShieldAlert, Users } from 'lucide-react';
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
import { apiRequest } from '@/lib/api';

interface AdminUserItem {
  id: string;
  email: string;
  fullName: string;
  role: string;
  kycStatus: string;
  kycSubmittedAt: string | null;
  kycReviewedAt: string | null;
  isLocked: boolean;
  createdAt: string;
  _count: {
    accounts: number;
  };
}

interface UsersResponse {
  total: number;
  page: number;
  pageSize: number;
  users: AdminUserItem[];
}

const KYC_BADGE_VARIANTS: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  approved: 'default',
  pending: 'secondary',
  rejected: 'destructive',
  unverified: 'outline',
};

export default function AdminUsersPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [roleFilter, setRoleFilter] = useState('');
  const [kycFilter, setKycFilter] = useState('');
  const [freezeTarget, setFreezeTarget] = useState<AdminUserItem | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    ...(roleFilter ? { role: roleFilter } : {}),
    ...(kycFilter ? { kycStatus: kycFilter } : {}),
  }).toString();

  const { data, isLoading, isPlaceholderData } = useQuery<UsersResponse>({
    queryKey: ['admin', 'users', page, roleFilter, kycFilter],
    queryFn: () => apiRequest<UsersResponse>(`/admin/users?${queryParams}`),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });

  const freezeMut = useMutation({
    mutationFn: (userId: string) =>
      apiRequest(`/admin/users/${userId}/freeze-accounts`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      setFreezeTarget(null);
    },
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <AdminGuard>
      <AppShell title="User Management">
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
          <div>
            <h1 className="text-2xl font-semibold">User Management</h1>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              View customer profiles, verification status, and freeze accounts if suspicious
              activity occurs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Label htmlFor="role-select" className="text-sm shrink-0">
                Role:
              </Label>
              <Select
                id="role-select"
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Roles</option>
                <option value="customer">Customer</option>
                <option value="admin">Admin</option>
                <option value="compliance">Compliance</option>
                <option value="support">Support</option>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="kyc-select" className="text-sm shrink-0">
                KYC:
              </Label>
              <Select
                id="kyc-select"
                value={kycFilter}
                onChange={(e) => {
                  setKycFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Statuses</option>
                <option value="unverified">Unverified</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </Select>
            </div>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5 text-[var(--primary)]" />
                Users Directory
              </CardTitle>
              <CardDescription>
                {data ? `${data.total} total accounts registered` : 'Loading users…'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {isLoading && !data && (
                <div className="space-y-3">
                  {[1, 2, 3, 4].map((i) => (
                    <Skeleton key={i} className="h-16 w-full" />
                  ))}
                </div>
              )}

              {data?.users.length === 0 && (
                <div className="flex items-center gap-2 py-8 text-sm text-[var(--muted-foreground)]">
                  <CheckCircle2 className="h-4 w-4 text-green-500" />
                  No users found matching the selected filters.
                </div>
              )}

              <div className="space-y-3">
                {data?.users.map((u) => (
                  <div
                    key={u.id}
                    className="flex flex-col gap-3 rounded-lg border p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{u.fullName}</span>
                        <span className="text-xs text-[var(--muted-foreground)]">
                          &lt;{u.email}&gt;
                        </span>
                        <Badge variant="outline">{u.role}</Badge>
                        <Badge variant={KYC_BADGE_VARIANTS[u.kycStatus] ?? 'outline'}>
                          KYC: {u.kycStatus}
                        </Badge>
                        {u.isLocked && (
                          <Badge variant="destructive" className="flex items-center gap-1">
                            <Lock className="h-3 w-3" /> Locked
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-[var(--muted-foreground)] flex flex-wrap gap-x-4">
                        <span>Accounts: {u._count.accounts}</span>
                        <span>Joined: {new Date(u.createdAt).toLocaleDateString()}</span>
                        {u.kycReviewedAt && (
                          <span>
                            KYC reviewed: {new Date(u.kycReviewedAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-red-300 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20"
                        onClick={() => setFreezeTarget(u)}
                      >
                        <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
                        Freeze Accounts
                      </Button>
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

        {/* Freeze Confirmation Dialog */}
        <Dialog
          open={!!freezeTarget}
          onClose={() => setFreezeTarget(null)}
          title="Freeze User Accounts"
          description={`Are you sure you want to freeze all active accounts for ${freezeTarget?.fullName} (${freezeTarget?.email})?`}
        >
          <div className="space-y-4">
            <p className="text-sm text-[var(--muted-foreground)]">
              This action immediately prevents any debit transactions from the user&apos;s accounts.
              An immutable audit log entry will be created.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setFreezeTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={freezeMut.isPending}
                onClick={() => freezeTarget && freezeMut.mutate(freezeTarget.id)}
              >
                {freezeMut.isPending ? 'Freezing…' : 'Confirm Freeze'}
              </Button>
            </div>
          </div>
        </Dialog>
      </AppShell>
    </AdminGuard>
  );
}
