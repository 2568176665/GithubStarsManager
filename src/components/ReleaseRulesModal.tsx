import React, { useMemo, useState } from 'react';
import { Filter, Minimize2, Webhook } from 'lucide-react';
import { useT } from '../i18n/useT';
import { useAppStore } from '../store/useAppStore';
import { useOptionalDialog } from '../hooks/useDialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import {
  DEFAULT_REPO_RELEASE_RULE,
  type ReleasePrereleaseMode,
  type RepoReleaseRule,
  type WebhookChannelConfig,
} from '../types/releaseMonitor';
import {
  previewRuleMatches,
  validateRepoReleaseRule,
} from '../features/releases/application/releaseRuleEngine';
import { validateWebhookChannelConfig } from '../features/releases/application/releaseWebhookValidation';
import { compactReleasesIfNeeded } from '../utils/releaseCompaction';

const RULE_STORAGE_KEY = 'gsm:release-global-rule-preview:v1';

function loadStoredRule(): RepoReleaseRule {
  try {
    const raw = window.localStorage.getItem(RULE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REPO_RELEASE_RULE };
    const parsed = JSON.parse(raw) as Partial<RepoReleaseRule>;
    return {
      prerelease_mode:
        parsed.prerelease_mode === 'include' || parsed.prerelease_mode === 'exclude'
          ? parsed.prerelease_mode
          : 'inherit',
      version_include_regex:
        typeof parsed.version_include_regex === 'string' ? parsed.version_include_regex : '',
      version_exclude_regex:
        typeof parsed.version_exclude_regex === 'string' ? parsed.version_exclude_regex : '',
    };
  } catch {
    return { ...DEFAULT_REPO_RELEASE_RULE };
  }
}

interface ReleaseRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ReleaseRulesModal: React.FC<ReleaseRulesModalProps> = ({ isOpen, onClose }) => {
  const t = useT('releases');
  const dialog = useOptionalDialog();
  const releases = useAppStore((state) => state.releases);
  const includePreRelease = useAppStore((state) => state.includePreRelease);

  const [rule, setRule] = useState<RepoReleaseRule>(() => loadStoredRule());
  const [webhookUrl, setWebhookUrl] = useState('');

  const validation = useMemo(() => validateRepoReleaseRule(rule), [rule]);
  const previewItems = useMemo(
    () =>
      validation.valid ? previewRuleMatches(releases.slice(0, 30), includePreRelease, rule) : [],
    [includePreRelease, releases, rule, validation.valid],
  );
  const matchedCount = useMemo(
    () => previewItems.filter((item) => item.matched).length,
    [previewItems],
  );

  const webhookValidation = useMemo(() => {
    if (!webhookUrl.trim()) return null;
    const channel: WebhookChannelConfig = {
      id: 'preview',
      name: 'Preview',
      enabled: true,
      template: 'generic',
      url: webhookUrl.trim(),
    };
    return validateWebhookChannelConfig(channel);
  }, [webhookUrl]);

  const handleSaveRule = () => {
    if (!validation.valid) return;
    try {
      window.localStorage.setItem(RULE_STORAGE_KEY, JSON.stringify(rule));
    } catch {
      // ignore storage errors
    }
    dialog?.toast(t('releaseRules.saved'), 'success');
  };

  const handleCompactReleases = () => {
    const state = useAppStore.getState();
    const before = JSON.stringify(state.releases).length;
    const compacted = compactReleasesIfNeeded(state.releases);
    const after = JSON.stringify(compacted).length;
    if (compacted !== state.releases) {
      useAppStore.setState({ releases: compacted });
    }
    const savedKb = Math.max(0, Math.round((before - after) / 1024));
    dialog?.toast(t('releaseRules.compacted', { kb: savedKb }), 'success');
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Filter className="h-5 w-5 text-muted-foreground" />
            {t('releaseRules.title')}
          </DialogTitle>
          <DialogDescription>{t('releaseRules.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t('releaseRules.prerelease-mode')}</span>
              <Select
                value={rule.prerelease_mode}
                onValueChange={(value) =>
                  setRule((prev) => ({
                    ...prev,
                    prerelease_mode: value as ReleasePrereleaseMode,
                  }))
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="inherit">{t('releaseRules.mode-inherit')}</SelectItem>
                  <SelectItem value="include">{t('releaseRules.mode-include')}</SelectItem>
                  <SelectItem value="exclude">{t('releaseRules.mode-exclude')}</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t('releaseRules.include-regex')}</span>
              <Input
                value={rule.version_include_regex}
                onChange={(e) =>
                  setRule((prev) => ({ ...prev, version_include_regex: e.target.value }))
                }
                placeholder="^v\d+\.\d+\.\d+$"
                className="h-9 text-xs font-mono"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t('releaseRules.exclude-regex')}</span>
              <Input
                value={rule.version_exclude_regex}
                onChange={(e) =>
                  setRule((prev) => ({ ...prev, version_exclude_regex: e.target.value }))
                }
                placeholder="alpha|beta|rc"
                className="h-9 text-xs font-mono"
              />
            </label>
          </div>

          {!validation.valid && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {t('releaseRules.invalid-regex')}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge variant="secondary">
              {t('releaseRules.preview-summary', {
                matched: matchedCount,
                total: previewItems.length,
              })}
            </Badge>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={handleCompactReleases}>
                <Minimize2 className="h-3.5 w-3.5 mr-1.5" />
                {t('releaseRules.compact-storage')}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleSaveRule}
                disabled={!validation.valid}
              >
                {t('releaseRules.save')}
              </Button>
            </div>
          </div>

          {previewItems.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded-lg border border-border divide-y divide-border">
              {previewItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between px-3 py-2 text-xs"
                >
                  <span className="font-mono truncate">{item.tag_name}</span>
                  <Badge variant={item.matched ? 'secondary' : 'outline'}>
                    {item.matched ? t('releaseRules.matched') : t('releaseRules.excluded')}
                  </Badge>
                </div>
              ))}
            </div>
          )}

          {/* Webhook URL validation utility */}
          <div className="space-y-2 border-t border-border pt-3">
            <label htmlFor="release-rules-webhook-url" className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Webhook className="h-3.5 w-3.5 text-muted-foreground" />
              {t('releaseRules.webhook-check-title')}
            </label>
            <Input
              id="release-rules-webhook-url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://example.com/webhook"
              className="h-9 text-xs font-mono"
            />
            {webhookValidation && (
              <p
                className={`text-xs ${
                  webhookValidation.url ? 'text-destructive' : 'text-success'
                }`}
              >
                {webhookValidation.url
                  ? t('releaseRules.webhook-invalid', { code: webhookValidation.url })
                  : t('releaseRules.webhook-valid')}
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
