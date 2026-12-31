import React, { useMemo, useState } from 'react';
import { Play, Plus, Trash2, Undo2, Workflow } from 'lucide-react';
import { useT } from '../i18n/useT';
import { useAppStore, getAllCategories } from '../store/useAppStore';
import { useShallow } from 'zustand/react/shallow';
import { useOptionalDialog } from '../hooks/useDialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { Switch } from './ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import {
  buildLocalRuleCommitPlan,
  evaluateLocalRulesDryRun,
} from '../features/repositories/application/localRuleEngine';
import type {
  LocalAutoRule,
  LocalRuleConditionField,
  LocalRuleOperator,
  LocalRuleUndoSnapshot,
} from '../types/localRule';

const STORAGE_KEY = 'gsm:local-auto-rules:v1';

function loadRules(): LocalAutoRule[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRules(rules: LocalAutoRule[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // ignore quota errors
  }
}

interface LocalRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const LocalRulesModal: React.FC<LocalRulesModalProps> = ({ isOpen, onClose }) => {
  const t = useT('repositories');
  const dialog = useOptionalDialog();
  const {
    repositories,
    language,
    customCategories,
    hiddenDefaultCategoryIds,
    defaultCategoryOverrides,
    releaseSubscriptions,
  } = useAppStore(
    useShallow((state) => ({
      repositories: state.repositories,
      language: state.language,
      customCategories: state.customCategories,
      hiddenDefaultCategoryIds: state.hiddenDefaultCategoryIds,
      defaultCategoryOverrides: state.defaultCategoryOverrides,
      releaseSubscriptions: state.releaseSubscriptions,
    })),
  );

  const categories = useMemo(
    () =>
      getAllCategories(customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides),
    [customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides],
  );

  const [rules, setRules] = useState<LocalAutoRule[]>(() => loadRules());
  const [name, setName] = useState('');
  const [field, setField] = useState<LocalRuleConditionField>('language');
  const [operator, setOperator] = useState<LocalRuleOperator>('equals');
  const [value, setValue] = useState('');
  const [assignCategory, setAssignCategory] = useState('');
  const [addTag, setAddTag] = useState('');
  const [lastUndo, setLastUndo] = useState<LocalRuleUndoSnapshot | null>(null);

  const dryRun = useMemo(
    () =>
      evaluateLocalRulesDryRun(repositories, rules, {
        existingReleaseSubscriptions: releaseSubscriptions,
      }),
    [releaseSubscriptions, repositories, rules],
  );

  const updateRules = (next: LocalAutoRule[]) => {
    setRules(next);
    saveRules(next);
  };

  const handleAddRule = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !value.trim()) return;
    const now = new Date().toISOString();
    const rule: LocalAutoRule = {
      id: `lr_${Date.now().toString(36)}`,
      name: name.trim(),
      enabled: true,
      combinator: 'ALL',
      conditions: [{ id: `c_${Date.now().toString(36)}`, field, operator, value: value.trim() }],
      actions: {
        ...(assignCategory && assignCategory !== '__none__' ? { assignCategory } : {}),
        ...(addTag.trim() ? { addTags: addTag.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
      },
      stopOnMatch: false,
      createdAt: now,
      updatedAt: now,
    };
    updateRules([...rules, rule]);
    setName('');
    setValue('');
    setAddTag('');
  };

  const handleApplyRules = () => {
    const plan = buildLocalRuleCommitPlan(dryRun.diffs, repositories, rules);
    if (plan.patches.length === 0 && plan.subscribeRepoIds.length === 0) {
      dialog?.toast(t('localRules.no-changes'), 'info');
      return;
    }
    const patchMap = new Map(plan.patches.map((p) => [p.id, p.patch]));
    const nextRepos = repositories.map((repo) => {
      const patch = patchMap.get(repo.id);
      return patch ? { ...repo, ...patch } : repo;
    });
    const nextSubs = new Set(releaseSubscriptions);
    for (const id of plan.subscribeRepoIds) nextSubs.add(id);
    useAppStore.setState({ repositories: nextRepos, releaseSubscriptions: nextSubs });
    setLastUndo(plan.snapshot);
    dialog?.toast(t('localRules.applied', { count: plan.patches.length }), 'success');
  };

  const handleUndo = () => {
    if (!lastUndo) return;
    const beforeMap = new Map(lastUndo.entries.map((entry) => [entry.repoId, entry.before]));
    const nextRepos = repositories.map((repo) => {
      const before = beforeMap.get(repo.id);
      return before ? { ...repo, ...before } : repo;
    });
    const nextSubs = new Set(releaseSubscriptions);
    for (const id of lastUndo.addedReleaseSubscriptionIds) nextSubs.delete(id);
    useAppStore.setState({ repositories: nextRepos, releaseSubscriptions: nextSubs });
    setLastUndo(null);
    dialog?.toast(t('localRules.undone'), 'info');
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Workflow className="h-5 w-5 text-muted-foreground" />
            {t('localRules.title')}
          </DialogTitle>
          <DialogDescription>{t('localRules.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <form
            onSubmit={handleAddRule}
            className="rounded-lg border border-border bg-muted/30 p-3 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('localRules.rule-name-placeholder')}
                aria-label={t('localRules.rule-name-placeholder')}
                className="h-8 text-xs"
              />
              <Input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={t('localRules.condition-value-placeholder')}
                aria-label={t('localRules.condition-value-placeholder')}
                className="h-8 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Select value={field} onValueChange={(v) => setField(v as LocalRuleConditionField)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="language">language</SelectItem>
                  <SelectItem value="topics">topics</SelectItem>
                  <SelectItem value="name">name</SelectItem>
                  <SelectItem value="description">description</SelectItem>
                  <SelectItem value="license">license</SelectItem>
                </SelectContent>
              </Select>
              <Select value={operator} onValueChange={(v) => setOperator(v as LocalRuleOperator)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="equals">equals</SelectItem>
                  <SelectItem value="contains">contains</SelectItem>
                  <SelectItem value="contains_any">contains_any</SelectItem>
                  <SelectItem value="regex">regex</SelectItem>
                </SelectContent>
              </Select>
              <Select value={assignCategory} onValueChange={setAssignCategory}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder={t('localRules.assign-category')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t('localRules.no-category')}</SelectItem>
                  {categories.map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={addTag}
                onChange={(e) => setAddTag(e.target.value)}
                placeholder={t('localRules.add-tags-placeholder')}
                aria-label={t('localRules.add-tags-placeholder')}
                className="h-8 text-xs"
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={!name.trim() || !value.trim()}>
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                {t('localRules.add-rule')}
              </Button>
            </div>
          </form>

          {rules.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
              {t('localRules.empty')}
            </div>
          ) : (
            <div className="rounded-lg border border-border divide-y divide-border">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Switch
                      checked={rule.enabled}
                      onCheckedChange={(checked) =>
                        updateRules(
                          rules.map((item) =>
                            item.id === rule.id ? { ...item, enabled: checked } : item,
                          ),
                        )
                      }
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">{rule.name}</p>
                      <p className="text-muted-foreground font-mono truncate">
                        {rule.conditions[0]?.field} {rule.conditions[0]?.operator} &quot;
                        {rule.conditions[0]?.value}&quot;
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                    aria-label={t('localRules.delete-rule')}
                    onClick={() => updateRules(rules.filter((item) => item.id !== rule.id))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
            <Badge variant="secondary">
              {t('localRules.dry-run-summary', {
                matched: dryRun.matchedCount,
                changed: dryRun.changedCount,
              })}
            </Badge>
            <div className="flex items-center gap-2">
              {lastUndo && (
                <Button type="button" variant="outline" size="sm" onClick={handleUndo}>
                  <Undo2 className="h-3.5 w-3.5 mr-1.5" />
                  {t('localRules.undo')}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={dryRun.changedCount === 0}
                onClick={handleApplyRules}
              >
                <Play className="h-3.5 w-3.5 mr-1.5" />
                {t('localRules.apply')}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
