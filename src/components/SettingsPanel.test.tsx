import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { SettingsPanel } from './SettingsPanel';
import { useAppStore } from '../store/useAppStore';

const hookState = vi.hoisted(() => ({
  backendAvailable: false,
  unindexedRepoCount: 0,
}));

vi.mock('../features/settings/hooks/useBackendAvailability', () => ({
  useBackendAvailability: () => hookState.backendAvailable,
}));

vi.mock('../features/settings/hooks/useVectorSearchActions', () => ({
  useVectorSearchActions: () => ({ unindexedRepoCount: hookState.unindexedRepoCount }),
}));

vi.mock('../store/useAppStore', () => ({
  useAppStore: vi.fn(),
}));

vi.mock('./settings/AppearancePanel', () => ({ AppearancePanel: () => <div data-testid="AppearancePanel-content" /> }));
vi.mock('./settings/GeneralPanel', () => ({ GeneralPanel: () => <div data-testid="GeneralPanel-content" /> }));
vi.mock('./settings/AIConfigPanel', () => ({ AIConfigPanel: () => <div data-testid="AIConfigPanel-content" /> }));
vi.mock('./settings/BackendPanel', () => ({ BackendPanel: () => <div data-testid="BackendPanel-content" /> }));
vi.mock('./settings/CategoryPanel', () => ({ CategoryPanel: () => <div data-testid="CategoryPanel-content" /> }));
vi.mock('./settings/DataManagementPanel', () => ({ DataManagementPanel: () => <div data-testid="DataManagementPanel-content" /> }));
vi.mock('./settings/MenuManagementPanel', () => ({ MenuManagementPanel: () => <div data-testid="MenuManagementPanel-content" /> }));
vi.mock('./settings/StarSyncPanel', () => ({ StarSyncPanel: () => <div data-testid="StarSyncPanel-content" /> }));
vi.mock('./settings/VectorSearchSettings', () => ({ VectorSearchSettings: () => <div data-testid="VectorSearchSettings-content" /> }));

vi.mock('./ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div data-testid="dialog-portal">{children}</div> : null,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const storeState = {
  language: 'zh' as const,
  setCurrentView: vi.fn(),
};

const mockUseAppStore = vi.mocked(useAppStore);

const getSidebar = () => document.querySelector<HTMLElement>('[data-context-sidebar="settings"]');

const expectSidebarTabs = (
  present: string[],
  absent: string[] = [],
) => {
  const sidebar = getSidebar();
  expect(sidebar).not.toBeNull();
  for (const id of present) {
    expect(
      within(sidebar as HTMLElement).getByRole('tab', { name: new RegExp(id) })
    ).toBeTruthy();
  }
  for (const id of absent) {
    expect(
      within(sidebar as HTMLElement).queryByRole('tab', { name: new RegExp(id) })
    ).toBeNull();
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = vi.fn();
  }
  hookState.backendAvailable = false;
  hookState.unindexedRepoCount = 0;
  sessionStorage.clear();
  mockUseAppStore.mockImplementation(((selector?: (state: typeof storeState) => unknown) => (
    selector ? selector(storeState) : storeState
  )) as typeof useAppStore);
});

afterEach(() => {
  sessionStorage.clear();
});

describe('SettingsPanel context sidebar ownership', () => {
  it('独立页面模式：唯一 settings 上下文侧栏，纯 SPA 不含 network/plugins/mcp，无仓库分类', () => {
    render(<SettingsPanel isOpen />);

    expect(document.querySelectorAll('[data-context-sidebar="settings"]')).toHaveLength(1);

    const sidebar = getSidebar() as HTMLElement;
    const tablist = within(sidebar).getByRole('tablist', { name: '设置标签页' });
    expect(within(tablist).getAllByRole('tab')).toHaveLength(9);
    expectSidebarTabs(['通用', '外观', '分类管理']);
    expectSidebarTabs([], ['网络设置', '插件管理', 'MCP服务']);

    // 仓库分类导航不允许串入设置页
    expect(screen.queryByText('仓库分类')).toBeNull();
    expect(screen.queryByText('添加分类')).toBeNull();
  });

  it('Modal 模式：不渲染 data-context-sidebar，只有设置标签页', () => {
    render(<SettingsPanel isOpen isModal onClose={vi.fn()} />);

    expect(document.querySelectorAll('[data-context-sidebar="settings"]')).toHaveLength(0);
    expect(screen.getAllByRole('tablist', { name: '设置标签页' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('tab', { name: '通用' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('仓库分类')).toBeNull();
  });

  it('切到 category Tab 后分类管理面板正常显示', async () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    render(<SettingsPanel isOpen />);

    const sidebar = getSidebar() as HTMLElement;
    fireEvent.click(within(sidebar).getByRole('tab', { name: '分类管理' }));

    await waitFor(() => {
      expect(screen.getByTestId('CategoryPanel-content')).toBeTruthy();
    });
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(screen.getByRole('tabpanel', { name: '分类管理' })).toBeTruthy();
    scrollToSpy.mockRestore();
  });

  it('切换 Tab 立即提交新面板内容，过渡只靠 150ms 淡入', async () => {
    render(<SettingsPanel isOpen isModal onClose={vi.fn()} />);

    const desktopTablist = screen.getAllByRole('tablist', { name: '设置标签页' })[0];
    fireEvent.click(within(desktopTablist).getByRole('tab', { name: '分类管理' }));

    // 回归：旧的"淡出 100ms → 切内容 → 120ms 转场锁"序列会让这里仍是通用面板
    const panel = screen.getByRole('tabpanel', { name: '分类管理' });
    await waitFor(() => {
      expect(within(panel).getByTestId('CategoryPanel-content')).toBeTruthy();
    });
    expect(panel).toHaveClass('motion-safe:animate-tab-fade');
  });

  it('Modal 切换 Tab 不改变文档滚动位置', async () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    render(<SettingsPanel isOpen isModal onClose={vi.fn()} />);

    const desktopTablist = screen.getAllByRole('tablist', { name: '设置标签页' })[0];
    fireEvent.click(within(desktopTablist).getByRole('tab', { name: '分类管理' }));

    await waitFor(() => {
      expect(screen.getByTestId('CategoryPanel-content')).toBeTruthy();
    });
    expect(scrollToSpy).not.toHaveBeenCalled();
    scrollToSpy.mockRestore();
  });
});

describe('SettingsPanel pending tab and event navigation', () => {
  it('sessionStorage pending tab 在挂载时立即生效', async () => {
    sessionStorage.setItem('gsm:pending-settings-tab', 'data');

    render(<SettingsPanel isOpen />);

    await waitFor(() => {
      expect(screen.getByTestId('DataManagementPanel-content')).toBeTruthy();
    });
    expect(sessionStorage.getItem('gsm:pending-settings-tab')).toBeNull();
  });

  it('gsm:navigate-to-settings-tab 事件继续生效', async () => {
    render(<SettingsPanel isOpen />);

    act(() => {
      window.dispatchEvent(
        new CustomEvent('gsm:navigate-to-settings-tab', {
          detail: { tab: 'vectorSearch' },
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('VectorSearchSettings-content')).toBeTruthy();
    });
  });
});
