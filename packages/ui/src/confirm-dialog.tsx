import { type ReactNode, useState } from 'react';
import { ResourceScope, useResource } from './action.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from './components/ui/dialog.tsx';
import { useTexts } from './i18n/context.tsx';
import type { ConfirmLabel, ResourceKey } from './resource-keys.ts';

const CONFIRM: ConfirmLabel = 'confirm';

/** What the confirm button reads while the caller holds it: inert, with the disabled look. */
const HELD = { blocked: true, pending: true };

/**
 * Back to what opened the dialog, or to the title of the page when it is gone.
 * A focus already placed stays: the page the confirmation led to has its own.
 * The page does not scroll: the operator finds it as they left it.
 */
function returnFocus(opener: Element | null) {
  const { activeElement, body } = document;
  if (activeElement !== null && activeElement !== body) return;
  if (opener instanceof HTMLElement && opener !== body && opener.isConnected) {
    opener.focus({ preventScroll: true });
    return;
  }
  document.querySelector('h1')?.focus({ preventScroll: true });
}

/**
 * A confirmation that runs one task on its own resource. The focus opens on
 * the cancel button and goes back where it came from. Until the task ends, Escape
 * and a click on the backdrop do not close it: these rules live here, so no
 * caller has to remember them.
 */
export function ConfirmDialog({
  resourceKey,
  title,
  description,
  confirmLabel,
  held = false,
  failureText,
  task,
  onDone,
  onClose,
}: {
  resourceKey: ResourceKey<ConfirmLabel>;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: string;
  /** What the confirmation says is not known yet: it cannot be given. */
  held?: boolean;
  /** What the dialog says of a failed task, by its error when the text depends on it. */
  failureText: string | ((error: unknown) => string);
  task: () => Promise<unknown>;
  /** Called once the task succeeded, before the dialog closes. */
  onDone?: () => void;
  onClose: () => void;
}) {
  const t = useTexts();
  const resource = useResource(resourceKey);
  const [failure, setFailure] = useState<{ error: unknown }>();
  // Read while rendering: once the dialog is mounted, the focus is in it.
  const [opener] = useState(() => document.activeElement);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !resource.blocked) onClose();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus(opener);
        }}
      >
        <ResourceScope resource={resource}>
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogDescription asChild>
            <div>{description}</div>
          </DialogDescription>
          {failure !== undefined && (
            <Alert variant="destructive" role="alert">
              {typeof failureText === 'string'
                ? failureText
                : failureText(failure.error)}
            </Alert>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              {t.common.cancel}
            </Button>
            <ResourceScope resource={held ? HELD : resource}>
              <Button
                variant="destructive"
                working={resource.working(CONFIRM)}
                onClick={() => {
                  setFailure(undefined);
                  void resource.run(task, {
                    label: CONFIRM,
                    onSuccess: () => {
                      onDone?.();
                      onClose();
                    },
                    onError: (error) => setFailure({ error }),
                  });
                }}
              >
                {confirmLabel}
              </Button>
            </ResourceScope>
          </DialogFooter>
        </ResourceScope>
      </DialogContent>
    </Dialog>
  );
}
