import { ArrowLeft } from 'lucide-react';
import { Link } from 'wouter';
import { useTexts } from './i18n/context.tsx';
import { useGuardedLink } from './leave-guard.tsx';

/** The way back to the server list, from the pages under « Serveurs ». */
export function BackLink() {
  const t = useTexts();
  const leave = useGuardedLink('/');
  return (
    <Link
      href="/"
      onClick={leave}
      className="focus-ring inline-flex items-center gap-1 self-start rounded-(--radius) text-sm font-medium text-(color:--muted-foreground) outline-none transition-colors duration-150 hover:text-(color:--foreground) hover:underline"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t.nav.servers}
    </Link>
  );
}
