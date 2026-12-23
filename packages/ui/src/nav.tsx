import { Link, useLocation } from 'wouter';
import { useTexts } from './i18n/context.tsx';
import { useGuardedLink } from './leave-guard.tsx';
import { cn } from './lib/utils.ts';

const ITEMS = [
  { href: '/', label: 'servers', prefixes: ['/servers', '/profiles', '/add'] },
  { href: '/secrets', label: 'secrets', prefixes: [] },
  { href: '/tokens', label: 'tokens', prefixes: [] },
  { href: '/backup', label: 'backup', prefixes: [] },
  { href: '/settings', label: 'settings', prefixes: [] },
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
        'focus-ring relative md:-mb-px flex h-11 items-center rounded-(--radius) px-2 sm:px-3 text-sm font-medium text-(color:--muted-foreground) outline-none transition-colors duration-150 hover:bg-(color:--accent) hover:text-(color:--foreground)',
        active &&
          "text-(color:--foreground) after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-(color:--primary) after:shadow-[0_0_calc(8px*var(--halo))_var(--primary)] after:content-['']",
      )}
    >
      {label}
    </Link>
  );
}

export function Nav() {
  const t = useTexts();
  return (
    <nav
      aria-label={t.nav.screens}
      className="order-last -mx-1 flex w-full gap-1 overflow-x-auto md:order-none md:mx-0 md:w-auto md:overflow-visible"
    >
      {ITEMS.map((item) => (
        <NavLink key={item.href} {...item} label={t.nav[item.label]} />
      ))}
    </nav>
  );
}
