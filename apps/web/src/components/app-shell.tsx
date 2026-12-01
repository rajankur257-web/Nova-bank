'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Bell,
  CalendarClock,
  CreditCard,
  FileText,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PieChart,
  Send,
  Shield,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { subscribeRealtimeStream, type RealtimeStreamEvent } from '@/lib/sse';
import { useTheme } from '@/lib/theme-context';
import { cn } from '@/lib/utils';
import { Alert } from './ui/alert';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { Skeleton } from './ui/skeleton';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/send', label: 'Send Money', icon: Send },
  { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/payees', label: 'Payees', icon: Users },
  { href: '/cards', label: 'Cards', icon: CreditCard },
  { href: '/scheduled-payments', label: 'Scheduled', icon: CalendarClock },
  { href: '/statements', label: 'Statements', icon: FileText },
  { href: '/insights', label: 'Insights & Budgets', icon: PieChart },
  { href: '/settings/security', label: 'MFA & KYC', icon: ShieldCheck },
] as const;

interface NotificationItem {
  id: string;
  eventType: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export function AppShell({
  title = 'NovaBank',
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, loading, sessionExpired, clearSessionExpired, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [liveBanner, setLiveBanner] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const notificationsQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<{ items: NotificationItem[] }>('/notifications'),
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (!loading && !user && !sessionExpired) {
      router.replace('/login');
    }
  }, [loading, user, sessionExpired, router]);

  useEffect(() => {
    if (!user) return;
    const unsubscribe = subscribeRealtimeStream(
      (event: RealtimeStreamEvent) => {
        if (event.type === 'balance.updated' || event.type === 'transfer.completed') {
          setLiveBanner('Live update: account balances & activity synced');
          void queryClient.invalidateQueries({ queryKey: ['accounts'] });
          void queryClient.invalidateQueries({ queryKey: ['transactions'] });
          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
          void queryClient.invalidateQueries({ queryKey: ['insights'] });
        } else if (event.type === 'alert.raised') {
          setLiveBanner('Security alert or account event received');
          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
        }
      },
      (connected) => setSseConnected(connected),
    );
    return unsubscribe;
  }, [user, queryClient]);

  const unreadCount = (notificationsQuery.data?.items ?? []).filter((n) => !n.readAt).length;

  async function markNotificationRead(id: string) {
    await apiRequest(`/notifications/${id}/read`, { method: 'POST' });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function handleLogout() {
    await logout();
    router.push('/login');
  }

  if (loading || (!user && !sessionExpired)) {
    return (
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col gap-6 p-6">
        <Skeleton className="h-14 w-full" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  const isAdmin = user && ['admin', 'compliance', 'support'].includes(user.role);

  const navContent = (
    <nav aria-label="Main navigation" className="flex flex-col gap-1">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileMenuOpen(false)}
            className={cn(
              'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200',
              active
                ? 'bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm'
                : 'text-[var(--muted-foreground)] hover:translate-x-0.5 hover:bg-[var(--muted)] hover:text-[var(--foreground)]',
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </Link>
        );
      })}

      {isAdmin && (
        <>
          <div className="my-2 border-t border-[var(--border)] pt-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)] px-3">
            Back-Office
          </div>
          <Link
            href="/admin"
            onClick={() => setMobileMenuOpen(false)}
            className={cn(
              'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
              pathname.startsWith('/admin')
                ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]',
            )}
          >
            <Shield className="h-4 w-4 shrink-0 text-amber-500" />
            <span>Admin Center</span>
          </Link>
        </>
      )}
    </nav>
  );

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <div className="mx-auto flex min-h-screen max-w-7xl">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-[var(--border)] bg-[var(--card)]/90 p-5 backdrop-blur-md lg:flex">
          <div className="space-y-6">
            <Link href="/dashboard" className="group flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-foreground)] shadow-sm transition-transform duration-200 group-hover:scale-105">
                <Landmark className="h-5 w-5" />
              </div>
              <div>
                <div className="text-base font-bold tracking-tight">NovaBank</div>
                <div className="text-[11px] text-[var(--muted-foreground)]">Digital Banking</div>
              </div>
            </Link>
            {navContent}
          </div>

          <div className="space-y-3 border-t border-[var(--border)] pt-4">
            {user && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--muted)]/60 p-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/15 font-semibold text-[var(--accent)]">
                    {user.fullName
                      .split(' ')
                      .map((part) => part[0])
                      .join('')
                      .slice(0, 2)
                      .toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--foreground)]">
                      {user.fullName}
                    </div>
                    <div className="truncate text-[var(--muted-foreground)]">{user.email}</div>
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <Badge variant={user.kycStatus === 'approved' ? 'success' : 'warning'}>
                    KYC: {user.kycStatus}
                  </Badge>
                  <Badge variant={user.mfaEnabled ? 'success' : 'secondary'}>
                    MFA: {user.mfaEnabled ? 'on' : 'off'}
                  </Badge>
                </div>
              </div>
            )}
            <Button variant="outline" className="w-full justify-start" onClick={handleLogout}>
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/50"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-50 flex w-72 flex-col justify-between bg-[var(--card)] p-5 shadow-xl">
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <span className="text-base font-bold">NovaBank</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Close navigation menu"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                {navContent}
              </div>
              <Button variant="outline" className="w-full justify-start" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
                Sign out
              </Button>
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--card)]/85 px-4 backdrop-blur-md sm:px-6">
            <div className="flex items-center gap-3">
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
              >
                <Menu className="h-5 w-5" />
              </Button>
              <h1 className="truncate text-lg font-semibold tracking-tight sm:text-xl">{title}</h1>
            </div>

            <div className="flex items-center gap-2">
              <Badge
                variant={sseConnected ? 'success' : 'outline'}
                className="hidden sm:inline-flex"
              >
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    sseConnected ? 'animate-beacon bg-emerald-500' : 'bg-slate-400',
                  )}
                />
                {sseConnected ? 'Live sync' : 'Connecting'}
              </Badge>

              <Button
                variant="ghost"
                size="icon"
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
                onClick={toggleTheme}
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>

              <Button
                variant="outline"
                size="sm"
                aria-label="Toggle notifications"
                onClick={() => setNotificationsOpen((prev) => !prev)}
              >
                <Bell className="h-4 w-4" />
                <span>{unreadCount}</span>
              </Button>

              <Link href="/send" className="hidden sm:inline-flex">
                <Button variant="accent" size="sm">
                  <Send className="h-3.5 w-3.5" />
                  Send Money
                </Button>
              </Link>
            </div>
          </header>

          {notificationsOpen && (
            <section
              aria-label="Notifications"
              className="animate-fade-up border-b border-[var(--border)] bg-[var(--card)] px-6 py-4"
            >
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold">Recent Notifications</h2>
                <Button variant="ghost" size="sm" onClick={() => setNotificationsOpen(false)}>
                  Close
                </Button>
              </div>
              {(notificationsQuery.data?.items ?? []).length === 0 ? (
                <p className="text-xs text-[var(--muted-foreground)]">No notifications yet.</p>
              ) : (
                <ul className="space-y-2">
                  {(notificationsQuery.data?.items ?? []).slice(0, 5).map((n) => (
                    <li
                      key={n.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-xs"
                    >
                      <div>
                        <div className="font-medium">{n.title}</div>
                        <div className="text-[var(--muted-foreground)]">{n.body}</div>
                      </div>
                      {!n.readAt ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void markNotificationRead(n.id)}
                        >
                          Mark read
                        </Button>
                      ) : (
                        <Badge variant="outline">Read</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <main key={pathname} className="animate-page-enter flex-1 space-y-6 p-4 sm:p-6">
            {liveBanner && (
              <Alert variant="info" className="flex items-center justify-between gap-3">
                <span>{liveBanner}</span>
                <Button variant="ghost" size="sm" onClick={() => setLiveBanner(null)}>
                  Dismiss
                </Button>
              </Alert>
            )}
            {children}
          </main>
        </div>
      </div>

      <Dialog
        open={sessionExpired}
        onClose={() => {
          clearSessionExpired();
          router.push('/login');
        }}
        title="Session expired"
        description="Your authentication session ended or was revoked for security."
      >
        <div className="flex justify-end gap-2">
          <Button
            onClick={() => {
              clearSessionExpired();
              router.push('/login');
            }}
          >
            Sign in again
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
