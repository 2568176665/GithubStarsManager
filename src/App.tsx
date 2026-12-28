import React, { Suspense, useEffect, useLayoutEffect, useMemo, useCallback, useDeferredValue, useRef } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { filterRepositoriesByCategory } from './utils/categoryUtils';

const LazyLoginScreen = React.lazy(() =>
  import('./components/LoginScreen').then((module) => ({ default: module.LoginScreen }))
);
import { Header } from './components/Header';
import { SkipLinks } from './components/SkipLinks';
import { SearchBar } from './components/SearchBar';
import { RepositoryList } from './components/RepositoryList';
import { CategorySidebar } from './components/CategorySidebar';
import { WorkspacePageHeader } from './components/WorkspacePageHeader';

import { DebugModeIndicator } from './components/DebugModeIndicator';

import { BackToTop } from './components/BackToTop';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SyncModeChoiceModal } from './components/SyncModeChoiceModal';
import { useAppStore, getAllCategories } from './store/useAppStore';
import { useSystemThemeSync } from './hooks/useSystemThemeSync';
import { resolveTheme, selectAppShellState } from './store/selectors';
import { useShallow } from 'zustand/react/shallow';
import { applyThemeTokens } from './utils/themeTokens';
import { changeAppLanguage, preloadNamespaces } from './i18n';
import { useAutoUpdateCheck } from './hooks/useAutoUpdateCheck';
import { logger } from './services/logger';
import { UpdateNotificationBanner } from './components/UpdateNotificationBanner';
import { SyncFailureBanner } from './components/SyncFailureBanner';
import { ListsPushIndicator } from './components/ListsPushIndicator';
import { useBackendLifecycle } from './features/lifecycle/hooks/useBackendLifecycle';
import type { AppState } from './types';
import { hasActiveSearchFilters } from './utils/repoSearch';
import { isElectron, loadEncryptedXAuthViaDesktop } from './services/electronProxy';
import { useT } from './i18n/useT';


const LazyReleaseTimeline = React.lazy(() => {
  preloadNamespaces(['releases']);
  return import('./components/ReleaseTimeline').then((module) => ({ default: module.ReleaseTimeline }));
});
const LazyForkTimeline = React.lazy(() => {
  preloadNamespaces(['releases']);
  return import('./components/ForkTimeline').then((module) => ({ default: module.ForkTimeline }));
});
const LazySettingsPanel = React.lazy(() => {
  preloadNamespaces(['settings', 'plugins']);
  return import('./components/SettingsPanel').then((module) => ({ default: module.SettingsPanel }));
});
const LazyDiscoveryView = React.lazy(() => {
  preloadNamespaces(['discovery']);
  return import('./components/DiscoveryView').then((module) => ({ default: module.DiscoveryView }));
});
const LazyGistView = React.lazy(() => {
  preloadNamespaces(['gists']);
  return import('./components/GistView').then((module) => ({ default: module.GistView }));
});

const ViewLoadingFallback: React.FC = () => (
  <div className="flex min-h-[12rem] items-center justify-center bg-background text-foreground" role="status" aria-live="polite">
    <div className="animate-pulse text-lg font-medium text-foreground">Loading...</div>
  </div>
);

// 懒视图只保留错误边界。Suspense 上移到 App 视图容器的外层：这样懒模块
// 加载期间整个淡入容器都不挂载，动画在目标内容真正提交时才开始播放，
// 而不是先在 loading 占位上播完。
const LazyViewBoundary: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ErrorBoundary>{children}</ErrorBoundary>
);

/**
 * Main repository view combining category sidebar, search bar, and repository list.
 * Switches between search results and full list based on active search filters.
 */

type AppView = AppState['currentView'];

const VIEW_PATHS: Record<AppView, string> = {
  repositories: '/',
  gists: '/gists',
  releases: '/releases',
  forks: '/forks',
  subscription: '/trending',
  settings: '/settings',
};

const PATH_VIEWS: Record<string, AppView> = Object.fromEntries(
  Object.entries(VIEW_PATHS).map(([view, path]) => [path, view as AppView]),
);

const resolveAppView = (view: unknown): AppView => (
  typeof view === 'string' && Object.prototype.hasOwnProperty.call(VIEW_PATHS, view)
    ? view as AppView
    : 'repositories'
);

/**
 * Keeps legacy store-based navigation working while making the URL canonical.
 * Route changes update the store; existing setCurrentView callers update the URL.
 */
const AppRouteSync: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const currentView = useAppStore((state) => state.currentView);
  const setCurrentView = useAppStore((state) => state.setCurrentView);
  const hasHydrated = useAppStore((state) => state.hasHydrated);
  const initializedRef = useRef(false);
  const lastLocationPathRef = useRef(location.pathname);
  const lastViewRef = useRef<AppView>(currentView);

  useEffect(() => {
    if (!hasHydrated) return;

    const routeView = PATH_VIEWS[location.pathname];

    if (!initializedRef.current) {
      initializedRef.current = true;
      lastLocationPathRef.current = location.pathname;
      lastViewRef.current = routeView ?? 'repositories';
      if (routeView && currentView !== routeView) {
        setCurrentView(routeView);
      }
      return;
    }

    if (location.pathname !== lastLocationPathRef.current) {
      lastLocationPathRef.current = location.pathname;
      if (routeView) {
        lastViewRef.current = routeView;
        if (currentView !== routeView) {
          setCurrentView(routeView);
        }
      } else {
        lastViewRef.current = 'repositories';
      }
      return;
    }

    if (currentView !== lastViewRef.current) {
      const nextView = resolveAppView(currentView);
      lastViewRef.current = nextView;
      navigate(VIEW_PATHS[nextView]);
    }
  }, [currentView, hasHydrated, location.pathname, navigate, setCurrentView]);

  return null;
};

const RepositoriesView = React.memo(({
  repositories,
  searchResults,
  searchFilters,
  selectedCategory,
  onCategorySelect
}: {
  repositories: AppState['repositories'];
  searchResults: AppState['searchResults'];
  searchFilters: AppState['searchFilters'];
  selectedCategory: string;
  onCategorySelect: (category: string) => void;
}) => {
  const t = useT('app');
  const isActive = hasActiveSearchFilters(searchFilters);
  const similarView = useAppStore((state) => state.similarView);
  const exitSimilarView = useAppStore((state) => state.exitSimilarView);
  const {
    language,
    customCategories,
    hiddenDefaultCategoryIds,
    defaultCategoryOverrides,
    categoryMatchMode,
  } = useAppStore(useShallow((state) => ({
    language: state.language,
    customCategories: state.customCategories,
    hiddenDefaultCategoryIds: state.hiddenDefaultCategoryIds,
    defaultCategoryOverrides: state.defaultCategoryOverrides,
    categoryMatchMode: state.categoryMatchMode,
  })));
  const allCategories = useMemo(
    () => getAllCategories(customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides),
    [customCategories, language, hiddenDefaultCategoryIds, defaultCategoryOverrides]
  );
  const currentCategory = allCategories.find((category) => category.id === selectedCategory);
  const currentCategoryRepositories = useMemo(() => {
    if (selectedCategory === 'all') return repositories;
    const category = allCategories.find((item) => item.id === selectedCategory);
    return category
      ? filterRepositoriesByCategory(repositories, category, categoryMatchMode)
      : [];
  }, [repositories, selectedCategory, allCategories, categoryMatchMode]);
  const analyzedRepositoryCount = currentCategoryRepositories.filter(
    (repository) => repository.analyzed_at && !repository.analysis_failed
  ).length;
  // Similar view preserves the user's sort preference, which is not a search
  // filter and must not trigger the "search takes precedence" exit.
  const hasActiveQueryOrFilter = hasActiveSearchFilters({
    ...searchFilters,
    sortBy: 'stars',
    sortOrder: 'desc',
  });

  // 相似视图下用户发起搜索时，自动退出相似视图（搜索优先于相似浏览，避免界面歧义）
  useEffect(() => {
    if (similarView?.active && hasActiveQueryOrFilter) {
      exitSimilarView();
    }
  }, [similarView?.active, hasActiveQueryOrFilter, exitSimilarView]);

  // 相似仓库视图激活时，列表数据源切换为相似结果，且忽略分类过滤
  const listRepositories = similarView?.active
    ? similarView.similarResults
    : (isActive ? searchResults : repositories);

  return (
    <div className="route-workspace">
      <CategorySidebar
        repositories={repositories}
        selectedCategory={selectedCategory}
        onCategorySelect={onCategorySelect}
      />
      <div className="workspace-content app-workspace-content space-y-5">
        <WorkspacePageHeader
          eyebrow={t('categorySidebar.workspace-label')}
          section={t('header.menu-repositories')}
          title={selectedCategory === 'all'
            ? t('categorySidebar.all-repositories')
            : currentCategory?.name ?? t('categorySidebar.all-repositories')}
          meta={(
            <>
              <span className="app-workspace-meta-pill">
                {t('categorySidebar.repository-count', { count: currentCategoryRepositories.length })}
              </span>
              {analyzedRepositoryCount > 0 && (
                <span className="app-workspace-meta-pill">
                  {t('searchResultStats.ai-analyzed-count', { count: analyzedRepositoryCount })}
                </span>
              )}
            </>
          )}
        />
        <SearchBar />
        <RepositoryList
          repositories={listRepositories}
          selectedCategory={similarView?.active ? 'all' : selectedCategory}
        />
      </div>
    </div>
  );
});
RepositoriesView.displayName = 'RepositoriesView';

const ReleasesView = React.memo(() => (
  <LazyViewBoundary>
    <LazyReleaseTimeline />
  </LazyViewBoundary>
));
ReleasesView.displayName = 'ReleasesView';

const GistsView = React.memo(() => (
  <LazyViewBoundary>
    <LazyGistView />
  </LazyViewBoundary>
));
GistsView.displayName = 'GistsView';

const ForksView = React.memo(() => (
  <LazyViewBoundary>
    <LazyForkTimeline />
  </LazyViewBoundary>
));
ForksView.displayName = 'ForksView';

const SettingsView = React.memo(() => (
  <LazyViewBoundary>
    <LazySettingsPanel />
  </LazyViewBoundary>
));
SettingsView.displayName = 'SettingsView';

const DiscoverySubscriptionView = React.memo(() => <LazyDiscoveryView />);
DiscoverySubscriptionView.displayName = 'DiscoverySubscriptionView';

function App() {
  const {
    isAuthenticated,
    selectedCategory,
    themeMode,
    systemTheme,
    themeTokens,
    language,
    hasHydrated,
    searchResults,
    searchFilters,
    repositories,
    setSelectedCategory,
  } = useAppStore(useShallow(selectAppShellState));

  useAutoUpdateCheck();
  useBackendLifecycle(hasHydrated);

  // 视图切换并发渲染：路由变化时先用延迟值继续渲染旧视图，新视图在低优先级
  // 渲染完再一次性提交，避免重视图（几百张卡片）同步挂载造成的长帧卡顿。
  const location = useLocation();
  const deferredLocation = useDeferredValue(location);

  const theme = resolveTheme(themeMode, systemTheme);
  useSystemThemeSync(themeMode);

  // Restore persisted frontend debug level at startup so capture is active
  // app-wide, not only after DiagnosticLogsPanel mounts.
  useEffect(() => {
    if (sessionStorage.getItem('gsm:frontend-debug') === 'true') {
      logger.setLevel('debug');
    }
  }, []);

  // Restore persisted encrypted X auth cookies on desktop startup after hydration completes (#356)
  useEffect(() => {
    if (!hasHydrated || !isElectron()) return;
    loadEncryptedXAuthViaDesktop().then((auth) => {
      if (auth) {
        const current = useAppStore.getState().xTweetAuth;
        if (!current || current.authToken !== auth.authToken || current.ct0 !== auth.ct0) {
          logger.info('xAuth', 'Restoring encrypted X auth from disk');
          useAppStore.getState().setXTweetAuth(auth);
        } else {
          logger.debug('xAuth', 'Encrypted X auth already matches in-memory state; skipping restore');
        }
      } else {
        logger.debug('xAuth', 'No encrypted X auth found on disk');
      }
    }).catch((err: unknown) => {
      logger.errorFromError('xAuth', 'Failed to load encrypted X auth from disk', err);
    });
  }, [hasHydrated]);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    // Suppress every color transition for one frame so the theme flip snaps
    // instead of smearing across the whole shell (better-ui recipe).
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{transition:none !important}';
    document.head.appendChild(style);
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => style.remove()));
    return () => {
      cancelAnimationFrame(raf);
      style.remove();
    };
  }, [theme]);

  // Theme token（开发守则 §14）：内联 CSS 变量覆盖样式表默认值；恢复默认时
  // 删掉内联值，样式表的 --radius / --primary 自然重新生效。
  useEffect(() => {
    applyThemeTokens(themeTokens);
  }, [themeTokens, theme]);

  // 滚动重置跟随延迟提交的视图：新视图提交的同一帧再回顶，避免旧视图
  // 还在屏上时滚动先跳、新内容后到的闪跳。用布局 effect 保证复位发生在
  // 新内容绘制之前（reduced-motion 下没有淡入遮盖位置跳变）。
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [deferredLocation.pathname]);

  // Language side effect: zustand 的 language 是唯一事实源，这里只负责装载
  // 语言包、切换 i18next 并同步 <html lang>。
  useEffect(() => {
    void changeAppLanguage(language);
  }, [language]);

  const handleCategorySelect = useCallback((category: string) => {
    // 相似仓库视图下点击分类 = 离开相似视图并切换到该分类，避免交互歧义
    if (useAppStore.getState().similarView?.active) {
      useAppStore.getState().exitSimilarView();
    }
    setSelectedCategory(category);
  }, [setSelectedCategory]);

  // Show loading state while store is hydrating to ensure correct theme is applied
  if (!hasHydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-foreground">
        <div className="animate-pulse text-lg font-medium text-foreground">
          Loading...
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <LazyLoginScreen />
      </Suspense>
    );
  }

  return (
    <div className="ui-shell min-h-screen transition-colors duration-200">
      <SkipLinks />
      <UpdateNotificationBanner />
      <SyncFailureBanner />
      <Header />
      <main id="main-content" tabIndex={-1} className="app-main focus:outline-none">
        <AppRouteSync />
        {/* key 化包裹层：视图切换时重挂载并重放 200ms 淡入，消除硬切的突兀感。
            只动 opacity（transform 动画期间会为 fixed 后代创建 containing block）。
            Suspense 在容器外层：懒加载 fallback 不在淡入容器内，动画等目标
            内容真正提交时才开始。Routes 读延迟 location，切换是低优先级更新，
            期间旧视图保持可见。 */}
        <Suspense fallback={<ViewLoadingFallback />}>
          <div key={deferredLocation.pathname} className="motion-safe:animate-fade-in">
            <Routes location={deferredLocation}>
              <Route
                path={VIEW_PATHS.repositories}
                element={
                  <RepositoriesView
                    repositories={repositories}
                    searchResults={searchResults}
                    searchFilters={searchFilters}
                    selectedCategory={selectedCategory}
                    onCategorySelect={handleCategorySelect}
                  />
                }
              />
              <Route path="/repositories" element={<Navigate to={VIEW_PATHS.repositories} replace />} />
              <Route path={VIEW_PATHS.gists} element={<GistsView />} />
              <Route path={VIEW_PATHS.releases} element={<ReleasesView />} />
              <Route path={VIEW_PATHS.forks} element={<ForksView />} />
              <Route
                path={VIEW_PATHS.subscription}
                element={
                  <ErrorBoundary variant="view">
                    <DiscoverySubscriptionView />
                  </ErrorBoundary>
                }
              />
              <Route path={VIEW_PATHS.settings} element={<SettingsView />} />
              <Route path="*" element={<Navigate to={VIEW_PATHS.repositories} replace />} />
            </Routes>
          </div>
        </Suspense>
      </main>
      <BackToTop />
      <DebugModeIndicator />
      <SyncModeChoiceModal />
      <ListsPushIndicator />
    </div>
  );
}

export default App;
