import React, { useRef, useState } from 'react';
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  Link2,
  Loader2,
  Lock,
  Unlink,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import { useT } from '../../i18n/useT';
import { getIntlLocale } from '../../i18n/format';
import { useAppStore } from '../../store/useAppStore';
import { useOptionalDialog } from '../../hooks/useDialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Switch } from '../ui/switch';
import { Badge } from '../ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import {
  buildAtomicRestorePatch,
  buildWorkspaceBackupPayload,
  parseWorkspaceBackupSummary,
  type WorkspaceBackupSummary,
} from '../../features/settings/application/workspaceBackup';
import { useGistSyncActions } from '../../features/settings/hooks/useGistSyncActions';

interface PendingSnapshotRestore {
  raw: Record<string, unknown>;
  summary: WorkspaceBackupSummary;
}

export const CloudSyncSection: React.FC = () => {
  const t = useT('settings');
  const language = useAppStore((state) => state.language);
  const dialog = useOptionalDialog();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingSnapshot, setPendingSnapshot] = useState<PendingSnapshotRestore | null>(null);
  const [bindInput, setBindInput] = useState('');

  const gistSync = useGistSyncActions();

  const handleExportV2 = () => {
    const payload = buildWorkspaceBackupPayload(useAppStore.getState());
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `gsm-workspace-v2-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    dialog?.toast(t('cloudSync.snapshot-exported'), 'success');
  };

  const handleSnapshotFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const summary = parseWorkspaceBackupSummary(parsed);
      if (!summary || !parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        dialog?.toast(t('cloudSync.snapshot-invalid'), 'error');
        return;
      }
      setPendingSnapshot({ raw: parsed as Record<string, unknown>, summary });
    } catch {
      dialog?.toast(t('cloudSync.snapshot-invalid'), 'error');
    }
  };

  const handleConfirmSnapshotRestore = () => {
    if (!pendingSnapshot) return;
    const patch = buildAtomicRestorePatch(useAppStore.getState(), pendingSnapshot.raw, {
      keepCurrentWebDAV: true,
    });
    useAppStore.setState(patch);
    setPendingSnapshot(null);
    dialog?.toast(
      t('cloudSync.snapshot-restored', {
        repos: pendingSnapshot.summary.repositoryCount,
        releases: pendingSnapshot.summary.releaseCount,
      }),
      'success',
    );
  };

  return (
    <section className="space-y-4">
      <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
        <Cloud className="w-5 h-5 text-muted-foreground" />
        {t('cloudSync.section-title')}
      </h3>

      {/* Workspace Snapshot v2.0 */}
      <div className="bg-card rounded-lg border border-border p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h4 className="font-medium text-foreground">{t('cloudSync.snapshot-title')}</h4>
            <p className="text-sm text-muted-foreground">{t('cloudSync.snapshot-desc')}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleExportV2}>
              <Download className="w-4 h-4 mr-1.5" />
              {t('cloudSync.export-v2')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-4 h-4 mr-1.5" />
              {t('cloudSync.restore-v2')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              className="sr-only"
              onChange={handleSnapshotFileChange}
            />
          </div>
        </div>
      </div>

      {/* GitHub Secret Gist Cloud Sync */}
      <div className="bg-card rounded-lg border border-border p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h4 className="font-medium text-foreground">{t('gistSync.title')}</h4>
              {gistSync.isBound && <Badge variant="secondary">{t('gistSync.bound')}</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">{t('gistSync.description')}</p>
          </div>
          <div className="text-xs text-muted-foreground flex flex-wrap gap-3 tabular-nums">
            <span>
              {t('gistSync.stat-categories', { count: gistSync.localStats.customCategoryCount })}
            </span>
            <span>
              {t('gistSync.stat-annotations', { count: gistSync.localStats.annotatedRepoCount })}
            </span>
            <span>
              {t('gistSync.stat-ai', { count: gistSync.localStats.aiAnalyzedRepoCount })}
            </span>
          </div>
        </div>

        {gistSync.isOwnerMismatch && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {t('gistSync.owner-mismatch', {
                bound: gistSync.config.ownerLogin ?? '',
                current: gistSync.ownerLogin ?? '',
              })}
            </span>
          </div>
        )}

        {gistSync.lastError && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {gistSync.lastError}
          </div>
        )}

        {/* Encryption toggle + passphrase */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <label className="flex items-center gap-2.5 text-sm text-foreground cursor-pointer">
            <Switch
              checked={gistSync.config.encryptionEnabled}
              onCheckedChange={gistSync.setEncryptionEnabled}
              disabled={gistSync.isBusy}
            />
            <Lock className="w-4 h-4 text-muted-foreground" />
            <span>{t('gistSync.enable-encryption')}</span>
          </label>
          <Input
            type="password"
            value={gistSync.passphrase}
            onChange={(e) => gistSync.setPassphrase(e.target.value)}
            placeholder={t('gistSync.passphrase-placeholder')}
            disabled={gistSync.isBusy}
            aria-label={t('gistSync.passphrase-placeholder')}
          />
        </div>

        {!gistSync.isBound ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void gistSync.createAndBind()}
                disabled={!gistSync.isAuthenticated || gistSync.isBusy}
              >
                {gistSync.isCreating ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-4 h-4 mr-1.5" />
                )}
                {t('gistSync.create-and-bind')}
              </Button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                value={bindInput}
                onChange={(e) => setBindInput(e.target.value)}
                placeholder={t('gistSync.bind-input-placeholder')}
                disabled={!gistSync.isAuthenticated || gistSync.isBusy}
                aria-label={t('gistSync.bind-input-placeholder')}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                disabled={!gistSync.isAuthenticated || !bindInput.trim() || gistSync.isBusy}
                onClick={async () => {
                  const ok = await gistSync.bindManifest(bindInput);
                  if (ok) setBindInput('');
                }}
              >
                {gistSync.isBinding ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <Link2 className="w-4 h-4 mr-1.5" />
                )}
                {t('gistSync.bind-existing')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground space-y-1">
              <div className="font-mono break-all">
                {t('gistSync.manifest-id')}: {gistSync.config.manifestGistId}
              </div>
              {gistSync.config.lastSyncedAt && (
                <div>
                  {t('gistSync.last-synced')}: {new Date(gistSync.config.lastSyncedAt).toLocaleString(getIntlLocale(language))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void gistSync.push()}
                disabled={!gistSync.isAuthenticated || gistSync.isBusy || gistSync.isOwnerMismatch}
              >
                {gistSync.isPushing ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-4 h-4 mr-1.5" />
                )}
                {t('gistSync.push')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void gistSync.preparePull()}
                disabled={!gistSync.isAuthenticated || gistSync.isBusy}
              >
                {gistSync.isPulling ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <CloudDownload className="w-4 h-4 mr-1.5" />
                )}
                {t('gistSync.pull-preview')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void gistSync.unbind()}
                disabled={gistSync.isBusy}
              >
                <Unlink className="w-4 h-4 mr-1.5" />
                {t('gistSync.unbind')}
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Snapshot Restore Confirm Dialog */}
      <Dialog open={pendingSnapshot !== null} onOpenChange={(open) => !open && setPendingSnapshot(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('cloudSync.restore-dialog-title')}</DialogTitle>
            <DialogDescription>{t('cloudSync.restore-dialog-desc')}</DialogDescription>
          </DialogHeader>
          {pendingSnapshot && (
            <div className="text-sm space-y-1 text-foreground">
              <div>
                {t('cloudSync.summary-version')}: v{pendingSnapshot.summary.version}
              </div>
              <div>
                {t('cloudSync.summary-repos', { count: pendingSnapshot.summary.repositoryCount })}
              </div>
              <div>
                {t('cloudSync.summary-releases', { count: pendingSnapshot.summary.releaseCount })}
              </div>
              <div>
                {t('cloudSync.summary-categories', {
                  count: pendingSnapshot.summary.customCategoryCount,
                })}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPendingSnapshot(null)}>
              {t('cloudSync.cancel')}
            </Button>
            <Button type="button" onClick={handleConfirmSnapshotRestore}>
              {t('cloudSync.confirm-restore')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remote Gist Pull Preview Dialog */}
      <Dialog
        open={gistSync.pendingInspection !== null}
        onOpenChange={(open) => !open && gistSync.cancelPull()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('gistSync.restore-dialog-title')}</DialogTitle>
            <DialogDescription>{t('gistSync.restore-dialog-desc')}</DialogDescription>
          </DialogHeader>
          {gistSync.pendingInspection && (
            <div className="text-sm space-y-1 text-foreground">
              <div>
                {t('gistSync.stat-categories', {
                  count: gistSync.pendingInspection.summary.customCategoryCount,
                })}
              </div>
              <div>
                {t('gistSync.stat-annotations', {
                  count: gistSync.pendingInspection.summary.annotatedRepoCount,
                })}
              </div>
              <div>
                {t('gistSync.stat-ai', {
                  count: gistSync.pendingInspection.summary.aiAnalyzedRepoCount,
                })}
              </div>
              <div>
                {t('gistSync.stat-subscriptions', {
                  count: gistSync.pendingInspection.summary.releaseSubscriptionCount,
                })}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={gistSync.cancelPull}
              disabled={gistSync.isRestoring}
            >
              {t('cloudSync.cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => void gistSync.confirmRestore()}
              disabled={gistSync.isRestoring}
            >
              {gistSync.isRestoring && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
              {t('cloudSync.confirm-restore')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
