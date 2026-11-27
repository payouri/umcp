import type { Client } from '@umcp/contracts';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { GlobalBanner, useBannerState } from './global-banner.tsx';

export function Page({
  client,
  title,
  children,
}: {
  client: Client;
  title: string;
  children: ReactNode;
}) {
  const { state, seen, unreachable } = useBannerState(client);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6">
      <header className="flex items-center gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm text-(color:--muted-foreground) hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Serveurs
        </Link>
        <h1 className="text-xl font-semibold">{title}</h1>
      </header>
      <GlobalBanner
        state={state}
        unseen={seen.unseen}
        unreachable={unreachable}
      />
      {children}
    </div>
  );
}
