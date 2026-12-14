import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useT } from '../i18n/useT';
import { useCategorySyncActions } from '../features/repositories/hooks/useCategorySyncActions';
import { useAppStore } from '../store/useAppStore';
import { Button } from './ui/button';

/**
 * Persistent reminder that local edits are not reaching the Worker.
 *
 * Until this existed, a failed push only produced a `logger.warn`, so a user
 * could keep editing for hours while the other device kept showing old data.
 * The store field is runtime-only: it is not persisted, so a reload clears it.
 */
export const SyncFailureBanner: React.FC = () => {
  const { syncError, setSyncError } = useAppStore(useShallow((state) => ({
    syncError: state.syncError,
    setSyncError: state.setSyncError,
  })));
  const { forceSyncToBackend } = useCategorySyncActions();
  const t = useT('app');
  const [isRetrying, setIsRetrying] = React.useState(false);

  if (!syncError) return null;

  const detailKey = syncError === 'unauthorized'
    ? 'syncFailureBanner.detail-unauthorized'
    : syncError === 'api-secret-missing'
      ? 'syncFailureBanner.detail-api-secret-missing'
      : 'syncFailureBanner.detail-failed';

  const handleRetry = () => {
    setIsRetrying(true);
    void forceSyncToBackend().finally(() => setIsRetrying(false));
  };

  return (
    <div role="alert" className="border-b border-border bg-warning/10 dark:border-border">
      <div className="mx-auto flex max-w-7xl items-start gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">{t('syncFailureBanner.title')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t(detailKey)}</p>
        </div>
        <Button
          type="button"
          onClick={handleRetry}
          disabled={isRetrying}
          className="shrink-0 gap-1.5"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
          {t('syncFailureBanner.retry')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setSyncError(null)}
          aria-label={t('syncFailureBanner.dismiss')}
          title={t('syncFailureBanner.dismiss')}
          className="shrink-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
};
