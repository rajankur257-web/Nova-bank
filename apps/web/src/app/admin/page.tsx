'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, FileText, Shield, Users } from 'lucide-react';
import Link from 'next/link';
import { AdminGuard } from '@/components/admin-guard';
import { AppShell } from '@/components/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api';

interface DashboardStats {
  pendingKyc: number;
  openAlerts: number;
  totalUsers: number;
  recentAudit: {
    id: string;
    actorUserId: string | null;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    createdAt: string;
  }[];
}

function StatCard({
  title,
  value,
  icon: Icon,
  href,
  variant = 'default',
}: {
  title: string;
  value: number | undefined;
  icon: React.ElementType;
  href: string;
  variant?: 'default' | 'warning' | 'danger';
}) {
  const colorMap = {
    default: 'text-[var(--primary)]',
    warning: 'text-amber-500',
    danger: 'text-red-500',
  };

  return (
    <Link href={href}>
      <Card className="cursor-pointer transition-shadow hover:shadow-md">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
          <Icon className={`h-4 w-4 ${colorMap[variant]}`} />
        </CardHeader>
        <CardContent>
          {value === undefined ? (
            <Skeleton className="h-8 w-16" />
          ) : (
            <div className="text-2xl font-bold">{value.toLocaleString()}</div>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}

function AuditRow({ entry }: { entry: DashboardStats['recentAudit'][0] }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--muted)]">
        <FileText className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{entry.action}</p>
        <p className="truncate text-xs text-[var(--muted-foreground)]">
          {entry.entityType}/{entry.entityId.slice(0, 8)} · {entry.actorRole}
        </p>
      </div>
      <p className="shrink-0 text-xs text-[var(--muted-foreground)]">
        {new Date(entry.createdAt).toLocaleTimeString()}
      </p>
    </div>
  );
}

export default function AdminDashboardPage() {
  const { data, isLoading, error } = useQuery<DashboardStats>({
    queryKey: ['admin', 'dashboard'],
    queryFn: () => apiRequest<DashboardStats>('/admin/dashboard'),
    refetchInterval: 30_000,
  });

  return (
    <AdminGuard>
      <AppShell title="Admin Back-Office">
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
          <div>
            <h1 className="text-2xl font-semibold">Admin Back-Office</h1>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              NovaBank operations dashboard — KYC queue, risk alerts, and audit log.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400">
              Failed to load dashboard statistics.
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard
              title="KYC Pending"
              value={data?.pendingKyc}
              icon={Clock}
              href="/admin/kyc"
              variant={data && data.pendingKyc > 0 ? 'warning' : 'default'}
            />
            <StatCard
              title="Open Risk Alerts"
              value={data?.openAlerts}
              icon={AlertTriangle}
              href="/admin/risk"
              variant={data && data.openAlerts > 0 ? 'danger' : 'default'}
            />
            <StatCard
              title="Total Users"
              value={data?.totalUsers}
              icon={Users}
              href="/admin/users"
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Quick links */}
            <Card>
              <CardHeader>
                <CardTitle>Quick Actions</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <Link href="/admin/kyc">
                  <Button variant="outline" className="w-full justify-start">
                    <Shield className="mr-2 h-4 w-4" />
                    Review KYC Queue
                    {data?.pendingKyc ? (
                      <Badge className="ml-auto" variant="destructive">
                        {data.pendingKyc}
                      </Badge>
                    ) : null}
                  </Button>
                </Link>
                <Link href="/admin/risk">
                  <Button variant="outline" className="w-full justify-start">
                    <AlertTriangle className="mr-2 h-4 w-4" />
                    Risk Alerts
                    {data?.openAlerts ? (
                      <Badge className="ml-auto" variant="destructive">
                        {data.openAlerts}
                      </Badge>
                    ) : null}
                  </Button>
                </Link>
                <Link href="/admin/audit">
                  <Button variant="outline" className="w-full justify-start">
                    <FileText className="mr-2 h-4 w-4" />
                    Audit Log
                  </Button>
                </Link>
                <Link href="/admin/users">
                  <Button variant="outline" className="w-full justify-start">
                    <Users className="mr-2 h-4 w-4" />
                    User Management
                  </Button>
                </Link>
              </CardContent>
            </Card>

            {/* Recent audit events */}
            <Card>
              <CardHeader>
                <CardTitle>Recent Audit Events</CardTitle>
                <CardDescription>Latest 5 entries from the hash-chained audit log</CardDescription>
              </CardHeader>
              <CardContent>
                {isLoading && (
                  <div className="space-y-3">
                    {[1, 2, 3].map((i) => (
                      <Skeleton key={i} className="h-10 w-full" />
                    ))}
                  </div>
                )}
                {data?.recentAudit.length === 0 && (
                  <div className="flex items-center gap-2 text-sm text-[var(--muted-foreground)]">
                    <CheckCircle2 className="h-4 w-4 text-green-500" />
                    No audit events yet.
                  </div>
                )}
                {data?.recentAudit.map((entry) => (
                  <AuditRow key={entry.id} entry={entry} />
                ))}
                {data && data.recentAudit.length > 0 && (
                  <Link href="/admin/audit" className="mt-2 block w-full">
                    <Button variant="ghost" size="sm" className="w-full">
                      View all →
                    </Button>
                  </Link>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </AppShell>
    </AdminGuard>
  );
}
