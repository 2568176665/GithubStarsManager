import React, { useMemo, useState } from 'react';
import { Copy, FileText, RefreshCw, ShieldAlert, AlertTriangle } from 'lucide-react';
import { useT } from '../i18n/useT';
import { useAppStore } from '../store/useAppStore';
import { useOptionalDialog } from '../hooks/useDialog';
import { safeWriteText } from '../utils/clipboardUtils';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Switch } from './ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import {
  buildLocalPeriodicDigestMarkdown,
  buildPeriodicDigestEntries,
  loadPeriodicDigestConfig,
  loadLatestPeriodicDigest,
  saveLatestPeriodicDigest,
  savePeriodicDigestConfig,
  type PeriodicReleaseDigest,
} from '../features/releases/application/periodicReleaseDigest';
import type { PeriodicDigestCadence, PeriodicDigestConfig } from '../types/releaseMonitor';

interface ReleasePeriodicDigestDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ReleasePeriodicDigestDrawer: React.FC<ReleasePeriodicDigestDrawerProps> = ({
  isOpen,
  onClose,
}) => {
  const t = useT('releases');
  const dialog = useOptionalDialog();
  const userLogin = useAppStore((state) => state.user?.login ?? null);
  const releases = useAppStore((state) => state.releases);
  const readReleases = useAppStore((state) => state.readReleases);

  const [config, setConfig] = useState<PeriodicDigestConfig>(() =>
    loadPeriodicDigestConfig(userLogin),
  );
  const [latestDigest, setLatestDigest] = useState<PeriodicReleaseDigest | null>(() =>
    loadLatestPeriodicDigest(userLogin),
  );

  const labels = useMemo(
    () => ({
      securityHeading: t('periodicDigest.section-security'),
      breakingHeading: t('periodicDigest.section-breaking'),
      generalHeading: t('periodicDigest.section-general'),
      emptyBody: t('periodicDigest.empty-body'),
    }),
    [t],
  );

  const preview = useMemo(
    () =>
      buildPeriodicDigestEntries(releases, {
        cadence: config.cadence,
        includeUnreadOnly: config.includeUnreadOnly,
        readReleaseIds: readReleases,
      }),
    [config.cadence, config.includeUnreadOnly, readReleases, releases],
  );

  const markdown = useMemo(
    () => buildLocalPeriodicDigestMarkdown(preview.entries, labels),
    [labels, preview.entries],
  );

  const handleUpdateConfig = (patch: Partial<PeriodicDigestConfig>) => {
    const next = savePeriodicDigestConfig(userLogin, { ...config, ...patch });
    setConfig(next);
  };

  const handleGenerate = () => {
    const now = new Date().toISOString();
    const digest: PeriodicReleaseDigest = {
      id: `digest-${Date.now()}`,
      cadence: config.cadence,
      generatedAt: now,
      periodStart: preview.periodStart,
      periodEnd: preview.periodEnd,
      source: 'local_fallback',
      markdown,
      stats: preview.stats,
      entries: preview.entries,
    };
    saveLatestPeriodicDigest(userLogin, digest);
    setLatestDigest(digest);
    handleUpdateConfig({ lastGeneratedAt: now });
    dialog?.toast(t('periodicDigest.generated-toast'), 'success');
  };

  const handleCopy = async () => {
    const result = await safeWriteText(markdown);
    dialog?.toast(
      result.success ? t('periodicDigest.copied') : (result.error || t('periodicDigest.copy-failed')),
      result.success ? 'success' : 'error',
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-muted-foreground" />
            {t('periodicDigest.title')}
          </DialogTitle>
          <DialogDescription>{t('periodicDigest.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-3">
              <Select
                value={config.cadence}
                onValueChange={(value) =>
                  handleUpdateConfig({ cadence: value as PeriodicDigestCadence })
                }
              >
                <SelectTrigger className="h-8 w-32 text-xs" aria-label={t('periodicDigest.cadence')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">{t('periodicDigest.cadence-daily')}</SelectItem>
                  <SelectItem value="weekly">{t('periodicDigest.cadence-weekly')}</SelectItem>
                </SelectContent>
              </Select>
              <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <Switch
                  checked={config.includeUnreadOnly}
                  onCheckedChange={(checked) => handleUpdateConfig({ includeUnreadOnly: checked })}
                />
                <span>{t('periodicDigest.unread-only')}</span>
              </label>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
                <Copy className="h-3.5 w-3.5 mr-1.5" />
                {t('periodicDigest.copy')}
              </Button>
              <Button type="button" size="sm" onClick={handleGenerate}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                {t('periodicDigest.generate')}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="secondary">
              {t('periodicDigest.stat-releases', { count: preview.stats.totalReleases })}
            </Badge>
            <Badge variant="secondary">
              {t('periodicDigest.stat-repos', { count: preview.stats.repoCount })}
            </Badge>
            {preview.stats.securityFixCount > 0 && (
              <Badge variant="destructive" className="gap-1">
                <ShieldAlert className="h-3 w-3" />
                {t('periodicDigest.stat-security', { count: preview.stats.securityFixCount })}
              </Badge>
            )}
            {preview.stats.breakingChangeCount > 0 && (
              <Badge variant="outline" className="gap-1">
                <AlertTriangle className="h-3 w-3" />
                {t('periodicDigest.stat-breaking', { count: preview.stats.breakingChangeCount })}
              </Badge>
            )}
          </div>

          {latestDigest && (
            <p className="text-xs text-muted-foreground">
              {t('periodicDigest.last-generated', {
                time: new Date(latestDigest.generatedAt).toLocaleString(),
              })}
            </p>
          )}

          <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-4 font-mono text-xs leading-relaxed text-foreground">
            {markdown}
          </pre>
        </div>
      </DialogContent>
    </Dialog>
  );
};
