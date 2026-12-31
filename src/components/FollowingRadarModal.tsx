import React, { useState } from 'react';
import { ExternalLink, Loader2, Radar, RefreshCw, Star, Users } from 'lucide-react';
import { useT } from '../i18n/useT';
import { avatarSrc } from '../services/avatarUrl';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { useFollowingRadar } from '../features/discovery/hooks/useFollowingRadar';
import type { FollowingRadarSortBy, FollowingRadarWindowDays } from '../types';

interface FollowingRadarModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const FollowingRadarModal: React.FC<FollowingRadarModalProps> = ({ isOpen, onClose }) => {
  const t = useT('discovery');
  const [windowDays, setWindowDays] = useState<FollowingRadarWindowDays>(30);
  const [sortBy, setSortBy] = useState<FollowingRadarSortBy>('resonance');

  const { repos, followedCount, budgetExhausted, isLoading, error, refresh } = useFollowingRadar(
    isOpen,
    windowDays,
    sortBy,
  );

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Radar className="h-5 w-5 text-muted-foreground" />
            {t('followingRadar.title')}
          </DialogTitle>
          <DialogDescription>{t('followingRadar.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={String(windowDays)}
                onValueChange={(value) => setWindowDays(Number(value) as FollowingRadarWindowDays)}
              >
                <SelectTrigger className="h-8 w-28 text-xs" aria-label={t('followingRadar.window-label')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="30">{t('followingRadar.window-30')}</SelectItem>
                  <SelectItem value="60">{t('followingRadar.window-60')}</SelectItem>
                  <SelectItem value="90">{t('followingRadar.window-90')}</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sortBy} onValueChange={(value) => setSortBy(value as FollowingRadarSortBy)}>
                <SelectTrigger className="h-8 w-36 text-xs" aria-label={t('followingRadar.sort-label')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="resonance">{t('followingRadar.sort-resonance')}</SelectItem>
                  <SelectItem value="recent">{t('followingRadar.sort-recent')}</SelectItem>
                </SelectContent>
              </Select>
              {followedCount > 0 && (
                <Badge variant="secondary" className="gap-1 text-xs">
                  <Users className="h-3 w-3" />
                  {t('followingRadar.followed-count', { count: followedCount })}
                </Badge>
              )}
              {budgetExhausted && (
                <Badge variant="outline" className="text-xs">
                  {t('followingRadar.partial-scan')}
                </Badge>
              )}
            </div>
            <Button type="button" variant="outline" size="sm" disabled={isLoading} onClick={refresh}>
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
              {t('followingRadar.refresh')}
            </Button>
          </div>

          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {isLoading && repos.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-sm text-muted-foreground gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t('followingRadar.loading')}</span>
            </div>
          ) : repos.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
              {t('followingRadar.empty')}
            </div>
          ) : (
            <div className="space-y-3">
              {repos.map((repo) => (
                <div
                  key={repo.id}
                  className="rounded-lg border border-border bg-card p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={repo.html_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-sm text-primary hover:underline truncate"
                        >
                          {repo.full_name}
                        </a>
                        {repo.followingRadar && (
                          <Badge variant="secondary" className="tabular-nums text-[11px]">
                            {t('followingRadar.resonance-count', {
                              count: repo.followingRadar.resonanceCount,
                            })}
                          </Badge>
                        )}
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                          <Star className="h-3 w-3" />
                          {repo.stargazers_count.toLocaleString()}
                        </span>
                      </div>
                      {repo.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2">
                          {repo.description}
                        </p>
                      )}
                    </div>
                    <Button asChild variant="ghost" size="icon" className="h-8 w-8 shrink-0">
                      <a
                        href={repo.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={repo.full_name}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  </div>
                  {repo.followingRadar && repo.followingRadar.stargazers.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
                      {repo.followingRadar.stargazers.slice(0, 6).map((stargazer) => (
                        <span
                          key={stargazer.login}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-foreground"
                        >
                          <img
                            src={avatarSrc(stargazer.avatar_url)}
                            alt={stargazer.login}
                            loading="lazy"
                            className="h-4 w-4 rounded-full"
                          />
                          <span>{stargazer.login}</span>
                        </span>
                      ))}
                    </div>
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
