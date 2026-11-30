import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const alertVariants = cva('rounded-xl border p-4 text-sm', {
  variants: {
    variant: {
      default: 'border-[var(--border)] bg-[var(--card)] text-[var(--foreground)]',
      info: 'border-sky-500/30 bg-sky-500/10 text-sky-900 dark:text-sky-200',
      success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200',
      warning: 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200',
      destructive: 'border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-200',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

export interface AlertProps
  extends HTMLAttributes<HTMLDivElement>, VariantProps<typeof alertVariants> {}

export function Alert({ className, variant, role = 'status', ...props }: AlertProps) {
  return <div role={role} className={cn(alertVariants({ variant, className }))} {...props} />;
}
