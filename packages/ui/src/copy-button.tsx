import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from './components/ui/button.tsx';
import { useTexts } from './i18n/context.tsx';

/** Copies `text` to the clipboard and says so with a toast. */
export function CopyButton({
  text,
  label,
  done,
}: {
  text: string;
  label: string;
  done: string;
}) {
  const t = useTexts();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error(t.common.copyFailed);
    }
  };
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      onClick={() => void copy()}
    >
      <Copy aria-hidden />
      {t.common.copy}
    </Button>
  );
}
