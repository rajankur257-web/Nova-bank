import Link from 'next/link';
import { formatMoney } from '@novabank/shared';
import { Button } from '@/components/ui/button';

export default function HomePage() {
  const sampleBalance = formatMoney(250_000n, 'INR');

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-6 px-6 py-16">
      <span className="inline-block w-fit rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
        Simulated Money (INR) · Double-Entry Ledger
      </span>
      <h1 className="text-4xl font-semibold tracking-tight">NovaBank Digital Banking</h1>
      <p className="max-w-xl text-base text-[var(--muted-foreground)]">
        Monorepo workspace scaffolded for M0. Sample integer-paise formatting via shared library:{' '}
        <strong className="text-[var(--foreground)]">{sampleBalance}</strong>.
      </p>
      <div className="flex gap-3">
        <Link href="/admin">
          <Button variant="outline">Admin Console</Button>
        </Link>
      </div>
    </main>
  );
}
