import { Link, useLocation } from 'wouter';
import { useGuardedLink } from './leave-guard.tsx';
import { cn } from './lib/utils.ts';

const ITEMS = [
  { href: '/', label: 'Serveurs', prefixes: ['/servers', '/profiles', '/add'] },
  { href: '/secrets', label: 'Secrets', prefixes: [] },
  { href: '/tokens', label: 'Jetons', prefixes: [] },
  { href: '/backup', label: 'Sauvegarde', prefixes: [] },
  { href: '/settings', label: 'Réglages', prefixes: [] },
] as const;

const within = (location: string, base: string) =>
  location === base || location.startsWith(`${base}/`);

function NavLink({
  href,
  label,
  prefixes,
}: {
  href: string;
  label: string;
  prefixes: readonly string[];
}) {
  const [location] = useLocation();
  const leave = useGuardedLink(href);
  const active =
    location === href || prefixes.some((prefix) => within(location, prefix));
  return (
    <Link
      href={href}
      onClick={leave}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'focus-ring relative md:-mb-px flex h-11 items-center rounded-(--radius) px-3 text-sm font-medium text-(color:--muted-foreground) outline-none transition-colors duration-150 hover:bg-(color:--accent) hover:text-(color:--foreground)',
        active &&
          "text-(color:--foreground) after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-(color:--primary) after:shadow-[0_0_calc(8px*var(--halo))_var(--primary)] after:content-['']",
      )}
    >
      {label}
    </Link>
  );
}

export function Nav() {
  return (
    <nav
      aria-label="Écrans"
      className="order-last -mx-1 flex w-full gap-1 overflow-x-auto md:order-none md:mx-0 md:w-auto md:overflow-visible"
    >
      {ITEMS.map((item) => (
        <NavLink key={item.href} {...item} />
      ))}
    </nav>
  );
}
