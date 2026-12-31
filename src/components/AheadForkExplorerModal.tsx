import React, { useMemo, useState } from 'react';
import { Copy, ExternalLink, GitFork, GitMerge, Loader2, RefreshCw } from 'lucide-react';
import { useT } from '../i18n/useT';
import { useOptionalDialog } from '../hooks/useDialog';
import { safeWriteText } from '../utils/clipboardUtils';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Switch } from './ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import {
  buildGitRemoteAddCommand,
  filterAndSortAheadForks,
  type AheadForkItem,
  type AheadForkSortBy,
} from '../features/repositories/application/aheadForkExplorer';
import { useAheadForkExplorer } from '../features/repositories/hooks/useAheadForkExplorer';
import type { ForkRepo } from '../types';

interface AheadForkExplorerModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetFork: ForkRepo | null;
}

export const AheadForkExplorerModal: React.FC<AheadForkExplorerModalProps> = ({
  isOpen,
  onClose,
  targetFork,
}) => {
  const t = useT('releases');
  const dialog = useOptionalDialog();

  const [sortBy, setSortBy] = useState<AheadForkSortBy>('ahead');
  const [hideEmptyShells, setHideEmptyShells] = useState(true);
  const [onlyRelay, setOnlyRelay] = useState(false);

  const { baseFullName, baseOwner, items, isLoading, error, reload: loadAheadForks } =
    useAheadForkExplorer(isOpen, targetFork, hideEmptyShells);

  const visibleItems = useMemo(() => {
    const sorted = filterAndSortAheadForks(items, {
      onlyAhead: hideEmptyShells,
      sortBy,
    });
    return onlyRelay ? sorted.filter((item) => item.relay.isRelay) : sorted;
  }, [hideEmptyShells, items, onlyRelay, sortBy]);

  const handleCopyRemote = async (item: AheadForkItem) => {
    const cmd = buildGitRemoteAddCommand(item.repo.owner.login, item.repo.html_url);
    const result = await safeWriteText(cmd);
    dialog?.toast(
      result.success ? t('aheadForks.remote-copied') : (result.error || t('aheadForks.copy-failed')),
      result.success ? 'success' : 'error',
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitFork className="h-5 w-5 text-muted-foreground" />
            {t('aheadForks.title')}
          </DialogTitle>
          <DialogDescription>
            {baseFullName ? t('aheadForks.description', { repo: baseFullName }) : t('aheadForks.select-fork-hint')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-3">
              <Select value={sortBy} onValueChange={(value) => setSortBy(value as AheadForkSortBy)}>
                <SelectTrigger className="h-8 w-36 text-xs" aria-label={t('aheadForks.sort-label')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ahead">{t('aheadForks.sort-ahead')}</SelectItem>
                  <SelectItem value="pushed">{t('aheadForks.sort-pushed')}</SelectItem>
                  <SelectItem value="stars">{t('aheadForks.sort-stars')}</SelectItem>
                </SelectContent>
              </Select>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <Switch checked={hideEmptyShells} onCheckedChange={setHideEmptyShells} />
                <span>{t('aheadForks.hide-empty')}</span>
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <Switch checked={onlyRelay} onCheckedChange={setOnlyRelay} />
                <span>{t('aheadForks.only-relay')}</span>
              </label>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading || !baseOwner}
              onClick={() => void loadAheadForks()}
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
              {t('aheadForks.refresh')}
            </Button>
          </div>

          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {isLoading ? (
            <div className="flex items-center justify-center py-10 text-sm text-muted-foreground gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t('aheadForks.loading')}</span>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
              {t('aheadForks.empty')}
            </div>
          ) : (
            <div className="space-y-3">
              {visibleItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-border bg-card p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={item.repo.html_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-sm text-primary hover:underline truncate"
                        >
                          {item.repo.full_name}
                        </a>
                        <Badge variant="secondary" className="tabular-nums">
                          +{item.aheadBy} / -{item.behindBy}
                        </Badge>
                        {item.relay.isRelay && (
                          <Badge variant="outline" className="gap-1">
                            <GitMerge className="h-3 w-3" />
                            {t('aheadForks.relay-badge')}
                          </Badge>
                        )}
                      </div>
                      {item.repo.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2">
                          {item.repo.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleCopyRemote(item)}
                      >
                        <Copy className="h-3.5 w-3.5 mr-1" />
                        {t('aheadForks.copy-remote')}
                      </Button>
                      <Button asChild variant="ghost" size="sm">
                        <a href={item.compareHtmlUrl} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-3.5 w-3.5 mr-1" />
                          {t('aheadForks.compare')}
                        </a>
                      </Button>
                    </div>
                  </div>
                  {item.commits.length > 0 && (
                    <ul className="space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
                      {item.commits.slice(0, 3).map((commit) => (
                        <li key={commit.sha} className="truncate font-mono">
                          <span className="text-foreground">{commit.shortSha}</span> {commit.firstLine}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
