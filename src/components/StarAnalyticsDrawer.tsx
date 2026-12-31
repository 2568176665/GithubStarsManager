import React, { useMemo, useState } from 'react';
import { BarChart3, ShieldAlert, Archive, Clock } from 'lucide-react';
import { useT } from '../i18n/useT';
import { useAppStore, getAllCategories } from '../store/useAppStore';
import { useShallow } from 'zustand/react/shallow';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import {
  computeStarAnalytics,
  type DistributionBucket,
} from '../features/repositories/application/starAnalytics';

interface StarAnalyticsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

const BucketList: React.FC<{ title: string; buckets: DistributionBucket[] }> = ({
  title,
  buckets,
}) => {
  if (buckets.length === 0) return null;
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3.5">
      <h4 className="text-xs font-medium text-foreground">{title}</h4>
      <div className="space-y-1.5">
        {buckets.slice(0, 8).map((bucket) => (
          <div key={bucket.key} className="space-y-0.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-foreground">{bucket.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {bucket.count} ({Math.round(bucket.ratio * 100)}%)
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary/70"
                style={{ width: `${Math.max(4, (bucket.count / maxCount) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export const StarAnalyticsDrawer: React.FC<StarAnalyticsDrawerProps> = ({ isOpen, onClose }) => {
  const t = useT('repositories');
  const [activeTab, setActiveTab] = useState<'overview' | 'hygiene'>('overview');

  const {
    repositories,
    language,
    customCategories,
    hiddenDefaultCategoryIds,
    defaultCategoryOverrides,
  } = useAppStore(
    useShallow((state) => ({
      repositories: state.repositories,
      language: state.language,
      customCategories: state.customCategories,
      hiddenDefaultCategoryIds: state.hiddenDefaultCategoryIds,
      defaultCategoryOverrides: state.defaultCategoryOverrides,
    })),
  );

  const allCategories = useMemo(
    () =>
      getAllCategories(customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides),
    [customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides],
  );

  const summary = useMemo(
    () => computeStarAnalytics(isOpen ? (repositories ?? []) : [], allCategories),
    [allCategories, isOpen, repositories],
  );

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-muted-foreground" />
            {t('starAnalytics.title')}
          </DialogTitle>
          <DialogDescription>{t('starAnalytics.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={activeTab === 'overview' ? 'secondary' : 'ghost'}
              className="h-7 px-3 text-xs"
              onClick={() => setActiveTab('overview')}
            >
              {t('starAnalytics.tab-overview')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTab === 'hygiene' ? 'secondary' : 'ghost'}
              className="h-7 px-3 text-xs"
              onClick={() => setActiveTab('hygiene')}
            >
              {t('starAnalytics.tab-hygiene', { count: summary.hygieneCandidates.length })}
            </Button>
          </div>

          {activeTab === 'overview' ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">{t('starAnalytics.total-active')}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {summary.coverage.totalActive}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">{t('starAnalytics.ai-coverage')}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {Math.round(summary.coverage.aiCoverageRatio * 100)}%
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">{t('starAnalytics.categorized')}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {summary.coverage.categorizedCount}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">{t('starAnalytics.stale-archived')}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {summary.coverage.archivedCount + summary.coverage.staleCount}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <BucketList title={t('starAnalytics.languages')} buckets={summary.languages} />
                <BucketList title={t('starAnalytics.categories')} buckets={summary.categories} />
                <BucketList title={t('starAnalytics.topics')} buckets={summary.topics} />
                <BucketList title={t('starAnalytics.licenses')} buckets={summary.licenses} />
              </div>

              {summary.monthlyGrowth.length > 0 && (
                <div className="rounded-lg border border-border bg-card p-3.5 space-y-2">
                  <h4 className="text-xs font-medium text-foreground">
                    {t('starAnalytics.monthly-growth')}
                  </h4>
                  <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5 items-end h-20">
                    {(() => {
                      const maxVal = Math.max(1, ...summary.monthlyGrowth.map((p) => p.count));
                      return summary.monthlyGrowth.map((point) => (
                        <div
                          key={point.month}
                          className="flex flex-col items-center gap-1"
                          title={`${point.month}: ${point.count}`}
                        >
                          <div
                            className="w-full rounded-t bg-primary/70"
                            style={{
                              height: `${Math.max(4, Math.round((point.count / maxVal) * 56))}px`,
                            }}
                          />
                          <span className="text-[10px] text-muted-foreground tabular-nums">
                            {point.month.slice(5)}
                          </span>
                        </div>
                      ));
                    })()}
                  </div>
                </div>
              )}
            </>
          ) : summary.hygieneCandidates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
              {t('starAnalytics.hygiene-empty')}
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto rounded-lg border border-border divide-y divide-border">
              {summary.hygieneCandidates.slice(0, 100).map((item) => (
                <div
                  key={item.repo.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <a
                      href={item.repo.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-primary hover:underline truncate block"
                    >
                      {item.repo.full_name}
                    </a>
                    <span className="text-muted-foreground">
                      {t('starAnalytics.months-since-push', { count: Math.round(item.monthsSincePush) })}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.reason === 'archived' || item.reason === 'both' ? (
                      <Badge variant="outline" className="gap-1">
                        <Archive className="h-3 w-3" />
                        {t('starAnalytics.reason-archived')}
                      </Badge>
                    ) : null}
                    {item.reason === 'stale' || item.reason === 'both' ? (
                      <Badge variant="outline" className="gap-1">
                        <Clock className="h-3 w-3" />
                        {t('starAnalytics.reason-stale')}
                      </Badge>
                    ) : null}
                    {item.hasLocalAssets && (
                      <Badge variant="secondary" className="gap-1">
                        <ShieldAlert className="h-3 w-3" />
                        {t('starAnalytics.has-local-assets')}
                      </Badge>
                    )}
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
