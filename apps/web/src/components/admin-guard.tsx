'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth-context';

const ADMIN_ROLES = ['admin', 'compliance', 'support'] as const;

/** Wraps any admin page; redirects non-admins to /dashboard. */
export function AdminGuard({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && (!user || !ADMIN_ROLES.includes(user.role as (typeof ADMIN_ROLES)[number]))) {
      router.replace('/dashboard');
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-sm text-[var(--muted-foreground)]">Loading…</div>
      </div>
    );
  }

  if (!user || !ADMIN_ROLES.includes(user.role as (typeof ADMIN_ROLES)[number])) return null;

  return <>{children}</>;
}
