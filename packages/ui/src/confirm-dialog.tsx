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

const CONFIRM = 'confirm';

/**
 * A confirmation that runs one task on its own resource. Until the task ends,
 * Escape and a click on the backdrop do not close it: the rule lives here, so
 * no caller has to remember it.
 */
export function ConfirmDialog({
  open,
  resourceKey,
  title,
  description,
  confirmLabel,
  failureText,
  task,
  onDone,
  onClose,
}: {
  open: boolean;
  resourceKey: string;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  failureText: string;
  task: () => Promise<unknown>;
  /** Called once the task succeeded, before the dialog closes. */
  onDone?: () => void;
  onClose: () => void;
}) {
  const resource = useResource(resourceKey);
  const [failed, setFailed] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !resource.blocked) onClose();
      }}
    >
      <DialogContent>
        {open && (
          <ResourceScope resource={resource}>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription asChild>
              <div>{description}</div>
            </DialogDescription>
            {failed && (
              <Alert variant="destructive" role="alert">
                {failureText}
              </Alert>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Annuler
              </Button>
              <Button
                variant="destructive"
                working={resource.working(CONFIRM)}
                onClick={() => {
                  setFailed(false);
                  void resource.run(task, {
                    label: CONFIRM,
                    onSuccess: () => {
                      onDone?.();
                      onClose();
                    },
                    onError: () => setFailed(true),
                  });
                }}
              >
                {confirmLabel}
              </Button>
            </DialogFooter>
          </ResourceScope>
        )}
      </DialogContent>
    </Dialog>
  );
}
