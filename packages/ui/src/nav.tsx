import { Link, useRoute } from 'wouter';
import { cn } from './lib/utils.ts';

const ITEMS = [
  { href: '/', label: 'Serveurs' },
  { href: '/secrets', label: 'Secrets' },
  { href: '/tokens', label: 'Jetons' },
  { href: '/backup', label: 'Sauvegarde' },
] as const;

function NavLink({ href, label }: { href: string; label: string }) {
  const [active] = useRoute(href);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'rounded-md px-3 py-1.5 text-sm font-medium hover:bg-(color:--accent)',
        active && 'bg-(color:--accent) text-(color:--accent-foreground)',
      )}
    >
      {label}
    </Link>
  );
}

export function Nav() {
  return (
    <nav aria-label="Écrans" className="flex gap-1">
      {ITEMS.map((item) => (
        <NavLink key={item.href} {...item} />
      ))}
    </nav>
  );
}
