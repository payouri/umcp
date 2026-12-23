import type { Client, Update } from '@umcp/contracts';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { ResourceScope, useResource } from './action.tsx';
import { DismissibleAlert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { useTexts } from './i18n/context.tsx';
import { updateResource, updatesCheckResource } from './resource-keys.ts';
import {
  ConfigNotReloaded,
  useAcceptVersion,
  useCheckVersions,
} from './state-query.ts';

/** A digest is 64 hex digits: twelve are enough to tell two apart. */
const shortVersion = (version: string) =>
  version.startsWith('sha256:') ? version.slice(0, 19) : version;

const publishedOn = (iso: string) => iso.slice(0, 10);

const updateId = ({ registry, package: name }: Update) => `${registry}:${name}`;

const BLOCKED_BY_CHECK = [updatesCheckResource];

/** One proposal. Its button is blocked by its own action and by the check. */
function UpdateRow({
  update,
  accept,
}: {
  update: Update;
  accept: (update: Update) => Promise<void>;
}) {
  const t = useTexts();
  const resource = useResource(updateResource(updateId(update)), {
    blockedBy: BLOCKED_BY_CHECK,
  });
  const [failed, setFailed] = useState<{ error: unknown }>();
  const change = `${shortVersion(update.current)} → ${shortVersion(update.latest)}`;

  const onAccept = () => {
    void resource.run(() => accept(update), {
      label: 'accept',
      onStart: () => setFailed(undefined),
      onError: (error) => setFailed({ error }),
    });
  };

  return (
    <li className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 text-(color:--card-foreground)">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate mono-inline font-medium">{update.package}</h3>
          <p className="text-sm text-(color:--muted-foreground)">
            {update.publishedAt === undefined
              ? t.servers.updates.followedBy(update.entries.join(', '))
              : t.servers.updates.followedByPublished(
                  update.entries.join(', '),
                  publishedOn(update.publishedAt),
                )}
          </p>
        </div>
        <ResourceScope resource={resource}>
          <Button
            variant="outline"
            size="sm"
            working={resource.working('accept')}
            aria-label={t.servers.updates.updateNamed(update.package, change)}
            onClick={onAccept}
          >
            {t.servers.updates.update(change)}
          </Button>
        </ResourceScope>
      </div>
      {failed !== undefined && (
        <DismissibleAlert
          label={t.servers.dismiss(update.package)}
          onDismiss={() => setFailed(undefined)}
        >
          {failed.error instanceof ConfigNotReloaded
            ? t.common.configNotReloaded
            : t.servers.updates.failed(update.package)}
        </DismissibleAlert>
      )}
    </li>
  );
}

/** The newer Versions par défaut, with the button that asks the registries now. */
export function UpdatesPanel({
  client,
  updates,
}: {
  client: Client;
  updates: readonly Update[];
}) {
  const t = useTexts();
  const check = useCheckVersions(client);
  const accept = useAcceptVersion(client);
  const checking = useResource(updatesCheckResource);
  const [checkFailed, setCheckFailed] = useState(false);

  const onCheck = () => {
    void checking.run(check, {
      onStart: () => setCheckFailed(false),
      onError: () => setCheckFailed(true),
    });
  };

  return (
    <section aria-labelledby="updates-title" className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 id="updates-title" className="text-xl font-semibold">
          {t.servers.updates.title}
        </h2>
        <ResourceScope resource={checking}>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            icon={<RefreshCw aria-hidden />}
            working={checking.pending}
            onClick={onCheck}
          >
            {t.servers.updates.check}
          </Button>
        </ResourceScope>
      </div>
      <p className="text-sm text-(color:--muted-foreground)">
        {t.servers.updates.hint}
      </p>
      {checkFailed && (
        <DismissibleAlert
          label={t.servers.updates.dismissCheck}
          onDismiss={() => setCheckFailed(false)}
        >
          {t.servers.updates.checkFailed}
        </DismissibleAlert>
      )}
      {updates.length === 0 && (
        <p className="text-sm text-(color:--muted-foreground)">
          {t.servers.updates.none}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {updates.map((update) => (
          <UpdateRow key={updateId(update)} update={update} accept={accept} />
        ))}
      </ul>
    </section>
  );
}
