import React, { useMemo, useState } from 'react';
import { Bell, Check, CheckCheck, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { useT } from '../i18n/useT';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import {
  filterNotifications,
  groupNotificationsByRepo,
  isHighPriorityNotification,
  listNotificationRepos,
  type WatchInboxReadFilter,
  type WatchInboxReasonFilter,
} from '../features/notifications/application/watchInboxFilters';
import type { GitHubNotificationThread } from '../types';

interface WatchInboxSheetProps {
  isOpen: boolean;
  onClose: () => void;
  threads: readonly GitHubNotificationThread[];
  isLoading: boolean;
  error: string | null;
  busyIds: ReadonlySet<string>;
  onRefresh: () => void;
  onMarkRead: (threadId: string) => void;
  onMarkDone: (threadId: string) => void;
}

const REASON_OPTIONS: WatchInboxReasonFilter[] = [
  'all',
  'mention',
  'review_requested',
  'assign',
  'security_alert',
  'subscribed',
];

export const WatchInboxSheet: React.FC<WatchInboxSheetProps> = ({
  isOpen,
  onClose,
  threads,
  isLoading,
  error,
  busyIds,
  onRefresh,
  onMarkRead,
  onMarkDone,
}) => {
  const t = useT('app');
  const [readFilter, setReadFilter] = useState<WatchInboxReadFilter>('unread');
  const [reasonFilter, setReasonFilter] = useState<WatchInboxReasonFilter>('all');
  const [repoFilter, setRepoFilter] = useState<string>('__all__');

  const repoOptions = useMemo(() => listNotificationRepos(threads), [threads]);
  const filtered = useMemo(
    () =>
      filterNotifications(threads, {
        readFilter,
        reasonFilter,
        repoFilter: repoFilter === '__all__' ? null : repoFilter,
      }),
    [readFilter, reasonFilter, repoFilter, threads],
  );
  const groups = useMemo(() => groupNotificationsByRepo(filtered), [filtered]);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-muted-foreground" />
            {t('watchInbox.title')}
          </DialogTitle>
          <DialogDescription>{t('watchInbox.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                <Button
                  type="button"
                  size="sm"
                  variant={readFilter === 'unread' ? 'secondary' : 'ghost'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setReadFilter('unread')}
                >
                  {t('watchInbox.filter-unread')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={readFilter === 'all' ? 'secondary' : 'ghost'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setReadFilter('all')}
                >
                  {t('watchInbox.filter-all')}
                </Button>
              </div>
              <Select
                value={reasonFilter}
                onValueChange={(value) => setReasonFilter(value as WatchInboxReasonFilter)}
              >
                <SelectTrigger className="h-8 w-36 text-xs" aria-label={t('watchInbox.reason-label')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REASON_OPTIONS.map((reason) => (
                    <SelectItem key={reason} value={reason}>
                      {t(`watchInbox.reason-${reason}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {repoOptions.length > 0 && (
                <Select value={repoFilter} onValueChange={setRepoFilter}>
                  <SelectTrigger className="h-8 w-44 text-xs" aria-label={t('watchInbox.repo-label')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">{t('watchInbox.repo-all')}</SelectItem>
                    {repoOptions.map((repoName) => (
                      <SelectItem key={repoName} value={repoName}>
                        {repoName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <Button type="button" variant="outline" size="sm" disabled={isLoading} onClick={onRefresh}>
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
              {t('watchInbox.refresh')}
            </Button>
          </div>

          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {isLoading && threads.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-sm text-muted-foreground gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t('watchInbox.loading')}</span>
            </div>
          ) : groups.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
              {t('watchInbox.empty')}
            </div>
          ) : (
            <div className="space-y-3">
              {groups.map((group) => (
                <div
                  key={group.repoFullName}
                  className="rounded-lg border border-border bg-card overflow-hidden"
                >
                  <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3.5 py-2">
                    <a
                      href={group.repoHtmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground hover:text-primary"
                    >
                      <span>{group.repoFullName}</span>
                      <ExternalLink className="h-3 w-3 text-muted-foreground" />
                    </a>
                    {group.unreadCount > 0 && (
                      <Badge variant="secondary" className="text-[11px] tabular-nums">
                        {group.unreadCount}
                      </Badge>
                    )}
                  </div>
                  <div className="divide-y divide-border">
                    {group.threads.map((thread) => {
                      const highPriority = isHighPriorityNotification(thread);
                      const isBusy = busyIds.has(thread.id);
                      return (
                        <div
                          key={thread.id}
                          className="flex items-start justify-between gap-3 px-3.5 py-2.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {thread.unread && (
                                <span className="h-2 w-2 rounded-full bg-primary shrink-0" />
                              )}
                              <span className="text-sm text-foreground break-words">
                                {thread.subject.title}
                              </span>
                              <Badge
                                variant={highPriority ? 'destructive' : 'outline'}
                                className="text-[10px]"
                              >
                                {thread.reason}
                              </Badge>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {thread.subject.type} · {new Date(thread.updated_at).toLocaleString()}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {thread.unread && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                disabled={isBusy}
                                title={t('watchInbox.mark-read')}
                                aria-label={t('watchInbox.mark-read')}
                                onClick={() => onMarkRead(thread.id)}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              disabled={isBusy}
                              title={t('watchInbox.mark-done')}
                              aria-label={t('watchInbox.mark-done')}
                              onClick={() => onMarkDone(thread.id)}
                            >
                              <CheckCheck className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
