



import { useT } from '../i18n/useT';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Download,
  FileCode2,
  Folder,
  FolderPlus,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  User,
  X,
  ListFilter,
  CheckCircle2,
  CircleDashed,
} from 'lucide-react';
import { GistCard } from './GistCard';
import { GistDetailModal } from './GistDetailModal';
import { GistEditorModal } from './GistEditorModal';
import { useGistActions, type GistCreateInput, type GistUpdateInput } from '../features/gists/hooks/useGistActions';
import { useGistFolders } from '../features/gists/hooks/useGistFolders';
import { buildGistsExportPayload, type GistExportFormat } from '../features/gists/application/gistExport';
import { GIST_FILTERS_RESET_EVENT } from '../features/command-palette/application/gistFilterReset';
import {
  getDescendantFolderIds,
  UNCATEGORIZED_FOLDER_ID,
} from '../utils/gistFolderUtils';
import { useAppStore } from '../store/useAppStore';
import type { Gist, GistCategoryId } from '../types';
import { filterAndSortGists, getGistCategoryItems, resolveGistAiSearchResults } from '../utils/gistUtils';
import { WorkspacePageHeader } from './WorkspacePageHeader';
import { ContextSidebarBody } from './ContextSidebarBody';

const categoryIcons = {
  all: FileCode2,
  starred: Star,
  mine: User,
};

const sortOptions = ['updated', 'created', 'name', 'files'] as const;
const gistCategories: GistCategoryId[] = ['all', 'starred', 'mine'];

export const GistView: React.FC = () => {
  const {
    user,
    gists,
    starredGists,
    gistSearchFilters,
    gistSearchResults,
    selectedGistCategory,

    setGistSearchFilters,
    setGistSearchResults,
    setSelectedGistCategory,
    setStarredGists,
    isRefreshing,
    isSearching,
    isAnalyzingAll,
    refreshGists,
    aiSearch: runAiSearch,
    cancelAiSearch,
    analyzeVisibleGists,
    fetchGistDetail,
    submitGist,
  } = useGistActions();
  const t = useT('gists');
  const [query, setQuery] = useState(gistSearchFilters.query);
  const [isComposing, setIsComposing] = useState(false);
  const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearSearchDebounce = useCallback(() => {
    if (searchDebounceTimerRef.current !== null) {
      clearTimeout(searchDebounceTimerRef.current);
      searchDebounceTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearSearchDebounce, [clearSearchDebounce]);
  const [detailGist, setDetailGist] = useState<Gist | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [editingGist, setEditingGist] = useState<Gist | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const detailRequestSeqRef = useRef(0);
  const aiSearchSeqRef = useRef(0);
  const prevGistCategoryRef = useRef(selectedGistCategory);

  const cancelActiveAiSearch = useCallback(() => {
    aiSearchSeqRef.current += 1;
    cancelAiSearch?.();
  }, [cancelAiSearch]);

  useEffect(() => {
    if (prevGistCategoryRef.current !== selectedGistCategory) {
      prevGistCategoryRef.current = selectedGistCategory;
      cancelActiveAiSearch();
    }
  }, [selectedGistCategory, cancelActiveAiSearch]);

  const categoryItems = useMemo(() => ({
    all: getGistCategoryItems('all', gists, starredGists, user?.login),
    starred: getGistCategoryItems('starred', gists, starredGists, user?.login),
    mine: getGistCategoryItems('mine', gists, starredGists, user?.login),
  }), [gists, starredGists, user?.login]);

  const currentCategoryItems = categoryItems[selectedGistCategory];
  const gistFolders = useGistFolders(user?.login, currentCategoryItems);

  const visibleGistResults = useMemo(() => {
    if (!selectedFolderId) return gistSearchResults;
    if (selectedFolderId === UNCATEGORIZED_FOLDER_ID) {
      return gistSearchResults.filter((gist) => !gistFolders.snippetFolderMap[gist.id]);
    }
    const allowedIds = new Set([
      selectedFolderId,
      ...getDescendantFolderIds(selectedFolderId, gistFolders.folders),
    ]);
    return gistSearchResults.filter((gist) => {
      const assigned = gistFolders.snippetFolderMap[gist.id];
      return Boolean(assigned && allowedIds.has(assigned));
    });
  }, [gistFolders.folders, gistFolders.snippetFolderMap, gistSearchResults, selectedFolderId]);

  useEffect(() => {
    const handleReset = () => {
      clearSearchDebounce();
      cancelActiveAiSearch();
      aiSearchSnapshotRef.current = null;
      setQuery('');
      setSelectedFolderId(null);
      setGistSearchFilters({ query: '', isAnalyzed: undefined, sortBy: 'updated', sortOrder: 'desc' });
    };
    window.addEventListener(GIST_FILTERS_RESET_EVENT, handleReset);
    return () => window.removeEventListener(GIST_FILTERS_RESET_EVENT, handleReset);
  }, [cancelActiveAiSearch, clearSearchDebounce, setGistSearchFilters]);

  const handleBatchExport = (format: GistExportFormat) => {
    const payload = buildGistsExportPayload(visibleGistResults, format, {
      customTagsMap: {},
      formatMissingNotice: (rawUrl) => t('gistExport.missing-content-notice', { url: rawUrl }),
    });
    const blob = new Blob([payload.content], { type: payload.mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = payload.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };
  const analyzedGistCount = currentCategoryItems.filter(
    (gist) => !!gist.analyzed_at && !gist.analysis_failed,
  ).length;
  const needsAnalysisGistCount = currentCategoryItems.length - analyzedGistCount;
  const aiSearchSnapshotRef = useRef<{
    query: string;
    category: GistCategoryId;
    sortBy: typeof gistSearchFilters.sortBy;
    sortOrder: typeof gistSearchFilters.sortOrder;
    results: Gist[];
  } | null>(null);

  useEffect(() => {
    const snapshot = aiSearchSnapshotRef.current;
    const matchesAiContext = snapshot
      && snapshot.query === gistSearchFilters.query
      && snapshot.category === selectedGistCategory;
    if (!matchesAiContext) {
      aiSearchSnapshotRef.current = null;
      setGistSearchResults(filterAndSortGists(currentCategoryItems, gistSearchFilters));
      return;
    }
    const preserveAiOrder = snapshot.sortBy === gistSearchFilters.sortBy
      && snapshot.sortOrder === gistSearchFilters.sortOrder;
    setGistSearchResults(resolveGistAiSearchResults(
      snapshot.results,
      currentCategoryItems,
      gistSearchFilters,
      preserveAiOrder,
    ));
  }, [currentCategoryItems, gistSearchFilters, selectedGistCategory, setGistSearchResults]);

  useEffect(() => {
    clearSearchDebounce();
    if (isComposing) return;
    if (query === gistSearchFilters.query) return;
    if (!query.trim()) {
      cancelActiveAiSearch();
      aiSearchSnapshotRef.current = null;
      setGistSearchFilters({ query: '' });
      return;
    }
    searchDebounceTimerRef.current = setTimeout(() => {
      searchDebounceTimerRef.current = null;
      cancelActiveAiSearch();
      aiSearchSnapshotRef.current = null;
      setGistSearchFilters({ query });
    }, 250);
    return clearSearchDebounce;
  }, [cancelActiveAiSearch, clearSearchDebounce, gistSearchFilters.query, isComposing, query, setGistSearchFilters]);

  const basicSearch = () => {
    clearSearchDebounce();
    cancelActiveAiSearch();
    aiSearchSnapshotRef.current = null;
    setGistSearchFilters({ query });
  };

  const aiSearch = () => {
    clearSearchDebounce();
    aiSearchSnapshotRef.current = null;
    const requestSeq = ++aiSearchSeqRef.current;
    const requestedQuery = query;
    const requestedCategory = selectedGistCategory;
    const requestedSortBy = gistSearchFilters.sortBy;
    const requestedSortOrder = gistSearchFilters.sortOrder;
    void runAiSearch(requestedQuery, currentCategoryItems, (results) => {
      if (requestSeq !== aiSearchSeqRef.current) return;
      aiSearchSnapshotRef.current = {
        query: requestedQuery,
        category: requestedCategory,
        sortBy: requestedSortBy,
        sortOrder: requestedSortOrder,
        results,
      };
    });
  };

  const openDetail = async (gist: Gist) => {
    const requestSeq = ++detailRequestSeqRef.current;
    setDetailGist(gist);
    setIsDetailOpen(true);
    const detail = await fetchGistDetail(gist);
    if (requestSeq !== detailRequestSeqRef.current || !detail) return;
    setDetailGist(detail);
  };

  const handleSubmitGist = async (input: GistCreateInput | GistUpdateInput) => {
    return submitGist(input, editingGist);
  };

  return (
    <div className="route-workspace w-full">
      <aside
        data-context-sidebar="gists"
        aria-label={t('gistView.context-sidebar')}
        className="context-sidebar w-full lg:w-(--app-sidebar-width) lg:flex-shrink-0 lg:self-start lg:overflow-visible! lg:max-h-none!"
      >
        <div className="context-sidebar-head">
          <div>
            <p className="app-side-eyebrow">{t('gistView.library-label')}</p>
            <div className="flex items-center gap-1">
              <h2 className="app-side-title">{t('gistView.sidebar-title')}</h2>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={t('gistView.gist-access-requires-the-gist-scope')}
                    className="inline-flex items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-(--ui-focus-ring)"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="start" className="max-w-xs whitespace-normal break-words border border-border bg-card p-3 text-xs text-muted-foreground shadow-dialog">
                  <p className="mb-1 font-medium text-foreground">
                    {t('gistView.gist-access-requires-the-gist-scope')}
                  </p>
                  <p className="leading-relaxed">
                    {t('gistView.if-your-private-gists-are-missing-or-you-cannot')}
                  </p>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
        <ContextSidebarBody>
          <section className="app-side-section" aria-label={t('gistView.scope')}>
            <p className="app-section-label app-side-group-label">{t('gistView.scope')}</p>
            <div className="app-side-list">
              {gistCategories.map(categoryId => {
                const Icon = categoryIcons[categoryId];
                const active = selectedGistCategory === categoryId;
                return (
                  <Button
                    key={categoryId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedGistCategory(categoryId)}
                    variant="ghost"
                    className="app-side-item justify-between"
                  >
                    <span className="app-side-item-label">
                      <Icon className="h-4 w-4" />
                      <span>{t(`gistView.category-${categoryId}`)}</span>
                    </span>
                    <span className="app-side-count">
                      {categoryItems[categoryId].length}
                    </span>
                  </Button>
                );
              })}
            </div>
          </section>

          <section className="app-side-section" aria-label={t('gistView.analysis-status')}>
            <p className="app-section-label app-side-group-label">{t('gistView.analysis-status')}</p>
            <div className="app-side-list">
              <Button
                type="button"
                aria-pressed={gistSearchFilters.isAnalyzed === undefined}
                onClick={() => setGistSearchFilters({ isAnalyzed: undefined })}
                variant="ghost"
                className="app-side-item justify-between"
              >
                <span className="app-side-item-label">
                  <ListFilter className="h-4 w-4" />
                  <span>{t('gistView.analysis-all')}</span>
                </span>
                <span className="app-side-count">{currentCategoryItems.length}</span>
              </Button>
              <Button
                type="button"
                aria-pressed={gistSearchFilters.isAnalyzed === true}
                onClick={() => setGistSearchFilters({ isAnalyzed: true })}
                variant="ghost"
                className="app-side-item justify-between"
              >
                <span className="app-side-item-label">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{t('gistView.analyzed')}</span>
                </span>
                <span className="app-side-count">{analyzedGistCount}</span>
              </Button>
              <Button
                type="button"
                aria-pressed={gistSearchFilters.isAnalyzed === false}
                onClick={() => setGistSearchFilters({ isAnalyzed: false })}
                variant="ghost"
                className="app-side-item justify-between"
              >
                <span className="app-side-item-label">
                  <CircleDashed className="h-4 w-4" />
                  <span>{t('gistView.needs-analysis')}</span>
                </span>
                <span className="app-side-count">{needsAnalysisGistCount}</span>
              </Button>
            </div>
          </section>

          <section className="app-side-section" aria-label={t('gistFolders.title')}>
            <p className="app-section-label app-side-group-label">{t('gistFolders.title')}</p>
            <div className="app-side-list">
              <Button
                type="button"
                aria-pressed={selectedFolderId === null}
                onClick={() => setSelectedFolderId(null)}
                variant="ghost"
                className="app-side-item justify-between"
              >
                <span className="app-side-item-label">
                  <Folder className="h-4 w-4" />
                  <span>{t('gistFolders.all')}</span>
                </span>
                <span className="app-side-count">{gistFolders.counts.total}</span>
              </Button>
              <Button
                type="button"
                aria-pressed={selectedFolderId === UNCATEGORIZED_FOLDER_ID}
                onClick={() => setSelectedFolderId(UNCATEGORIZED_FOLDER_ID)}
                variant="ghost"
                className="app-side-item justify-between"
              >
                <span className="app-side-item-label">
                  <Folder className="h-4 w-4" />
                  <span>{t('gistFolders.uncategorized')}</span>
                </span>
                <span className="app-side-count">{gistFolders.counts.uncategorized}</span>
              </Button>
              {gistFolders.flatOptions.map((folder) => (
                <div key={folder.id} className="flex items-center gap-1">
                  <Button
                    type="button"
                    aria-pressed={selectedFolderId === folder.id}
                    onClick={() => setSelectedFolderId(folder.id)}
                    variant="ghost"
                    className="app-side-item min-w-0 flex-1 justify-between"
                    style={{ paddingLeft: `${0.75 + folder.depth * 0.75}rem` }}
                  >
                    <span className="app-side-item-label min-w-0">
                      <Folder className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{folder.name}</span>
                    </span>
                    <span className="app-side-count">
                      {gistFolders.counts.byFolderId[folder.id] ?? 0}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={t('gistFolders.delete-folder')}
                    title={t('gistFolders.delete-folder')}
                    onClick={() => {
                      gistFolders.deleteFolder(folder.id);
                      if (selectedFolderId === folder.id) setSelectedFolderId(null);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              <form
                className="mt-1 flex items-center gap-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const created = gistFolders.createFolder(newFolderName);
                  if (created) setNewFolderName('');
                }}
              >
                <Input
                  value={newFolderName}
                  onChange={(event) => setNewFolderName(event.target.value)}
                  placeholder={t('gistFolders.new-folder-placeholder')}
                  aria-label={t('gistFolders.new-folder-placeholder')}
                  className="h-8 min-w-0 flex-1 text-xs"
                />
                <Button
                  type="submit"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  disabled={!newFolderName.trim()}
                  aria-label={t('gistFolders.add-folder')}
                  title={t('gistFolders.add-folder')}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </Button>
              </form>
            </div>
          </section>
        </ContextSidebarBody>
        <div className="context-sidebar-foot">
          <div className="app-side-foot-status">
            <span className="app-status-dot" aria-hidden="true" />
            <span>{t(`gistView.category-${selectedGistCategory}`)}</span>
          </div>
          <div className="app-side-foot-meta">
            <span>{t('gistView.gist-count', { count: currentCategoryItems.length })}</span>
            <span>{t('gistView.analyzed-count', { count: analyzedGistCount })}</span>
          </div>
        </div>
      </aside>

      <section className="workspace-content app-workspace-content w-full min-w-0 flex-1 space-y-5 lg:self-start">
        <WorkspacePageHeader
          eyebrow={t('gistView.library-label')}
          title={t('app:header.menu-gists')}
          meta={(
            <span className="app-workspace-meta-pill">
              {t('gistView.v1-gists', { v1: visibleGistResults.length })}
            </span>
          )}
        />
        <div className="ui-toolbar app-page-toolbar app-gist-toolbar p-4">
          <div className="flex flex-col gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onCompositionStart={() => setIsComposing(true)}
                  onCompositionEnd={() => setIsComposing(false)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && !isComposing) basicSearch();
                  }}
                  aria-label={t('gistView.search-gists-filenames-or-summaries')}
                  className="ui-field w-full py-2 pl-9 pr-9 text-sm text-foreground dark:text-foreground"
                  placeholder={t('gistView.search-gists-filenames-summaries')}
                />
                {query && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      clearSearchDebounce();
                      aiSearchSnapshotRef.current = null;
                      setQuery('');
                      setGistSearchFilters({ query: '' });
                    }}
                    aria-label={t('gistView.clear-search')}
                    title={t('gistView.clear-search')}
                    className="absolute right-2 top-1/2 h-7 w-7 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-muted-foreground dark:hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
              <Button
                type="button"
                onClick={aiSearch}
                disabled={isSearching || !query.trim()}
                className="ui-button-primary inline-flex items-center gap-2 px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSearching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
                {t('gistView.ai-search')}
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={analyzeVisibleGists}
                  disabled={isAnalyzingAll || gistSearchResults.length === 0}
                  className="ui-button inline-flex items-center gap-2 px-3 py-2 text-sm disabled:opacity-50"
                >
                  {isAnalyzingAll ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
                  {t('gistView.ai-analyze')}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  onClick={refreshGists}
                  disabled={isRefreshing}
                  className="ui-button-primary inline-flex items-center gap-2 px-3 py-2 text-sm disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                  {t('gistView.sync')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleBatchExport('markdown')}
                  disabled={visibleGistResults.length === 0}
                  className="ui-button inline-flex items-center gap-1.5 px-3 py-2 text-sm"
                >
                  <Download className="h-4 w-4" />
                  {t('gistExport.export-md')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleBatchExport('json')}
                  disabled={visibleGistResults.length === 0}
                  className="ui-button inline-flex items-center gap-1.5 px-3 py-2 text-sm"
                >
                  <Download className="h-4 w-4" />
                  {t('gistExport.export-json')}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={gistSearchFilters.sortBy}
                  onValueChange={(value) => {
                    if (sortOptions.some((option) => option === value)) {
                      setGistSearchFilters({ sortBy: value as typeof sortOptions[number] });
                    }
                  }}
                >
                  <SelectTrigger aria-label={t('gistView.gist-sort-order')} className="ui-field h-9 w-40 px-3 py-1 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sortOptions.map(option => (
                      <SelectItem key={option} value={option}>
                        {t(`gistView.sort-${option}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setGistSearchFilters({ sortOrder: gistSearchFilters.sortOrder === 'desc' ? 'asc' : 'desc' })}
                  className="ui-button px-3 py-2 text-sm"
                >
                  {gistSearchFilters.sortOrder === 'desc' ? t('gistView.desc') : t('gistView.asc')}
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setEditingGist(null);
                    setIsEditorOpen(true);
                  }}
                  className="ui-button-primary inline-flex items-center gap-2 px-3 py-2 text-sm font-medium"
                >
                  <Plus className="h-4 w-4" />
                  {t('gistView.new')}
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between text-sm text-muted-foreground dark:text-muted-foreground">
          <span>{t('gistView.v1-gists', { v1: visibleGistResults.length })}</span>
          {gistSearchFilters.query && <span>{t('gistView.search-applied')}</span>}
        </div>

        {visibleGistResults.length > 0 ? (
          <div className="app-flat-list app-gist-list">
            {visibleGistResults.map(gist => (
              <GistCard
                key={gist.id}
                gist={gist}
                isMine={gist.owner?.login === user?.login}
                onOpen={openDetail}
                onEdit={(target) => {
                  setEditingGist(target);
                  setIsEditorOpen(true);
                }}
                onUnstarred={(gistId) => {
                  const latestStarred = useAppStore.getState().starredGists;
                  setStarredGists(latestStarred.filter(item => item.id !== gistId));
                }}
              />
            ))}
          </div>
        ) : (
          <div className="ui-empty-state p-12 text-center">
            {currentCategoryItems.length > 0
              ? t('gistView.no-gists-match-the-current-filters')
              : t('gistView.no-gists-yet-sync-to-fetch-data-or-create-a-new')}
          </div>
        )}
      </section>

      <GistDetailModal
        gist={detailGist}
        isOpen={isDetailOpen}
        onClose={() => setIsDetailOpen(false)}
        folderOptions={gistFolders.flatOptions}
        selectedFolderId={detailGist ? (gistFolders.snippetFolderMap[detailGist.id] ?? null) : null}
        onAssignFolder={gistFolders.assignGistToFolder}
      />
      <GistEditorModal
        gist={editingGist}
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        onSubmit={handleSubmitGist}
      />
    </div>
  );
};
