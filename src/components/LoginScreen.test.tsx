import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from './ui/tooltip';

const mocks = vi.hoisted(() => ({
  safeReadText: vi.fn(),
  loginWithAuthToken: vi.fn(),
  restoreBackendSession: vi.fn(),
  setupBackendGitHubToken: vi.fn(),
  syncBackendData: vi.fn(),
  configuredBackendUrl: null as string | null,
  store: {
    setUser: vi.fn(),
    setGitHubToken: vi.fn(),
    setBackendApiSecret: vi.fn(),
    backendApiSecret: null as string | null,
    accountWorkspaces: {} as Record<string, unknown>,
  },
}));

vi.mock('../utils/clipboardUtils', () => ({ safeReadText: mocks.safeReadText }));
vi.mock('../features/lifecycle/hooks/useLoginActions', () => ({
  useLoginActions: () => ({
    authenticateWithGitHub: vi.fn(),
    syncTokenToBackend: vi.fn().mockResolvedValue({ ok: true }),
    configuredBackendUrl: mocks.configuredBackendUrl,
    loginWithAuthToken: mocks.loginWithAuthToken,
    restoreBackendSession: mocks.restoreBackendSession,
    setupBackendGitHubToken: mocks.setupBackendGitHubToken,
    syncBackendData: mocks.syncBackendData,
  }),
}));
vi.mock('../store/useAppStore', () => ({
  useAppStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      setUser: mocks.store.setUser,
      setGitHubToken: mocks.store.setGitHubToken,
      setBackendApiSecret: mocks.store.setBackendApiSecret,
      backendApiSecret: mocks.store.backendApiSecret,
      repositories: [],
      gists: [],
      starredGists: [],
      releases: [],
      forks: [],
      customCategories: [],
      categoryOrder: [],
      hiddenDefaultCategoryIds: [],
      defaultCategoryOverrides: {},
      categoryListIdMap: {},
      lastSync: null,
      accountWorkspaces: mocks.store.accountWorkspaces,
      language: 'zh',
      setLanguage: vi.fn(),
      theme: 'light',
      setTheme: vi.fn(),
    }),
}));

import { LoginScreen } from './LoginScreen';

const enterGitHubMode = () => {
  render(
    <TooltipProvider>
      <LoginScreen />
    </TooltipProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: /使用 GitHub Token 登录/ }));
};

const enterBackendMode = async () => {
  enterGitHubMode();
  fireEvent.click(screen.getByRole('button', { name: /已有后端数据/ }));
  return {
    urlInput: await screen.findByLabelText('后端 URL'),
    apiKeyInput: screen.getByLabelText('API Key'),
  };
};

describe('LoginScreen auth token default login', () => {
  beforeEach(() => {
    mocks.loginWithAuthToken.mockReset();
    mocks.store.setUser.mockReset();
    mocks.store.setGitHubToken.mockReset();
    mocks.store.setBackendApiSecret.mockReset();
    mocks.syncBackendData.mockReset();
    mocks.syncBackendData.mockResolvedValue(undefined);
  });

  it('defaults to Worker Auth Token login and enters app on valid token', async () => {
    const user = { id: 1, login: 'syquui', name: 'Syquui', avatar_url: '', email: null };
    mocks.loginWithAuthToken.mockResolvedValueOnce({
      status: 'connected',
      githubToken: 'worker-env',
      user,
    });

    render(<TooltipProvider><LoginScreen /></TooltipProvider>);
    expect(screen.getByText('访问验证')).toBeVisible();
    expect(screen.queryByText('GitHub Token 权限')).toBeNull();

    fireEvent.change(screen.getByLabelText('Auth Token'), { target: { value: 'syquui123' } });
    fireEvent.click(screen.getByRole('button', { name: /验证并进入/ }));

    await waitFor(() => {
      expect(mocks.store.setBackendApiSecret).toHaveBeenCalledWith('syquui123');
      expect(mocks.store.setGitHubToken).toHaveBeenCalledWith('worker-env');
      expect(mocks.store.setUser).toHaveBeenCalledWith(user);
    });
  });

  it('rolls back auth secret and displays error on unauthorized token', async () => {
    mocks.loginWithAuthToken.mockResolvedValueOnce({ status: 'unauthorized' });

    render(<TooltipProvider><LoginScreen /></TooltipProvider>);
    fireEvent.change(screen.getByLabelText('Auth Token'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: /验证并进入/ }));

    expect(await screen.findByText('Auth Token 无效，请检查后重试')).toBeVisible();
    expect(mocks.store.setBackendApiSecret).toHaveBeenLastCalledWith(null);
  });
});

describe('LoginScreen token guidance', () => {
  it('explains Star permissions before sign-in and defaults to classic token', () => {
    enterGitHubMode();
    expect(screen.getByText('GitHub Token 权限')).toBeVisible();
    expect(screen.getByRole('tab', { name: '经典 Token' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('public_repo')).toBeVisible();

    fireEvent.click(screen.getByRole('tab', { name: '细粒度 Token' }));
    expect(screen.getByText('Starring')).toBeVisible();
  });

  it('shows limitation warning on fine-grained tab and allows switching to classic', () => {
    enterGitHubMode();
    fireEvent.click(screen.getByRole('tab', { name: '细粒度 Token' }));
    expect(screen.getByText('细粒度 Token 限制说明')).toBeVisible();
    expect(screen.getByText(/无法稳定跨组织\/他人仓库 Star 或取消 Star/)).toBeVisible();
    expect(screen.getByText(/不支持 Star 列表（Lists）双向同步/)).toBeVisible();

    const switchBtn = screen.getByRole('button', { name: /经典 Token（点击切换）/ });
    fireEvent.click(switchBtn);

    expect(screen.getByRole('tab', { name: '经典 Token' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('public_repo')).toBeVisible();
  });

  it('adapts GitHub token creation link to the active mode', () => {
    enterGitHubMode();
    const link = screen.getByRole('link', { name: '在GitHub上创建token →' });
    expect(link).toHaveAttribute('href', 'https://github.com/settings/tokens/new?description=GithubStarsManager&scopes=public_repo,gist,user');

    fireEvent.click(screen.getByRole('tab', { name: '细粒度 Token' }));
    expect(link).toHaveAttribute('href', 'https://github.com/settings/personal-access-tokens/new');
  });
});

describe('LoginScreen 后端登录', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.safeReadText.mockResolvedValue({ success: false, error: 'empty' });
    mocks.syncBackendData.mockReset().mockResolvedValue(undefined);
    mocks.store.backendApiSecret = null;
    mocks.store.accountWorkspaces = {};
  });

  it('Ctrl+V 粘贴只写入当前聚焦的输入框', async () => {
    mocks.safeReadText.mockResolvedValue({ success: true, text: 'https://backend.example.com' });
    const { urlInput, apiKeyInput } = await enterBackendMode();

    fireEvent.keyDown(urlInput, { key: 'v', ctrlKey: true });

    await waitFor(() => expect(urlInput).toHaveValue('https://backend.example.com'));
    expect(apiKeyInput).toHaveValue('');
    expect(mocks.safeReadText).toHaveBeenCalledOnce();
  });

  it('拒绝远程 HTTP 后端地址，且不发起后端请求', async () => {
    const { urlInput, apiKeyInput } = await enterBackendMode();

    fireEvent.change(urlInput, { target: { value: 'http://backend.example.com' } });
    fireEvent.change(apiKeyInput, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '连接并恢复数据' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('后端地址无效');
    expect(mocks.restoreBackendSession).not.toHaveBeenCalled();
  });

  it('后端保存的 GitHub Token 失效时引导到令牌配置步骤', async () => {
    mocks.restoreBackendSession.mockResolvedValue({ status: 'restored-token-invalid' });
    const { urlInput, apiKeyInput } = await enterBackendMode();

    fireEvent.change(urlInput, { target: { value: 'https://backend.example.com' } });
    fireEvent.change(apiKeyInput, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '连接并恢复数据' }));

    expect(await screen.findByText('后端保存的 GitHub Token 无法使用，请重新配置')).toBeInTheDocument();
    expect(screen.getByLabelText('GitHub Personal Access Token')).toHaveAttribute('id', 'backend-github-token');
  });

  it('连接已有后端成功后先拉后端数据再登录', async () => {
    mocks.restoreBackendSession.mockResolvedValue({
      status: 'connected',
      githubToken: 'ghp_restored',
      user: { id: 1, login: 'octocat' },
    });
    const { urlInput, apiKeyInput } = await enterBackendMode();

    fireEvent.change(urlInput, { target: { value: 'https://backend.example.com' } });
    fireEvent.change(apiKeyInput, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '连接并恢复数据' }));

    await waitFor(() => expect(mocks.store.setUser).toHaveBeenCalledWith({ id: 1, login: 'octocat' }));
    expect(mocks.syncBackendData).toHaveBeenCalledOnce();
    expect(mocks.store.setGitHubToken).toHaveBeenCalledWith('ghp_restored');
    expect(mocks.syncBackendData.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.store.setUser.mock.invocationCallOrder[0],
    );
  });

  it('后端数据同步失败时不提交登录状态', async () => {
    mocks.restoreBackendSession.mockResolvedValue({
      status: 'connected',
      githubToken: 'ghp_restored',
      user: { id: 1, login: 'octocat' },
    });
    mocks.syncBackendData.mockRejectedValueOnce(new Error('sync failed'));
    const { urlInput, apiKeyInput } = await enterBackendMode();

    fireEvent.change(urlInput, { target: { value: 'https://backend.example.com' } });
    fireEvent.change(apiKeyInput, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '连接并恢复数据' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('sync failed');
    expect(mocks.store.setUser).not.toHaveBeenCalled();
    expect(mocks.store.setGitHubToken).not.toHaveBeenCalled();
    expect(mocks.store.setBackendApiSecret).toHaveBeenLastCalledWith(null);
  });

  it('令牌配置流程同步失败时不提交登录状态', async () => {
    mocks.restoreBackendSession.mockResolvedValue({ status: 'github-token-required' });
    mocks.setupBackendGitHubToken.mockResolvedValue({ id: 1, login: 'octocat' });
    mocks.syncBackendData.mockRejectedValueOnce(new Error('sync failed'));
    const { urlInput, apiKeyInput } = await enterBackendMode();

    fireEvent.change(urlInput, { target: { value: 'https://backend.example.com' } });
    fireEvent.change(apiKeyInput, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '连接并恢复数据' }));

    const tokenInput = await screen.findByLabelText('GitHub Personal Access Token');
    fireEvent.change(tokenInput, { target: { value: 'ghp_new' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并继续' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('sync failed');
    expect(mocks.store.setUser).not.toHaveBeenCalled();
    expect(mocks.store.setGitHubToken).not.toHaveBeenCalled();
  });

  it('当本地存在已归档的自定义分类时弹出冲突确认对话框并确认覆盖', async () => {
    mocks.store.accountWorkspaces = {
      '1': {
        repositories: [],
        customCategories: [{ id: 'cat-1', name: 'Cat', icon: '', isCustom: true, keywords: [] }],
      },
    };
    mocks.restoreBackendSession.mockResolvedValue({
      status: 'connected',
      githubToken: 'ghp_restored',
      user: { id: 1, login: 'octocat' },
    });
    const { urlInput, apiKeyInput } = await enterBackendMode();

    fireEvent.change(urlInput, { target: { value: 'https://backend.example.com' } });
    fireEvent.change(apiKeyInput, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '连接并恢复数据' }));

    expect(await screen.findByText('本地数据冲突')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '使用后端数据' }));

    await waitFor(() => expect(mocks.store.setUser).toHaveBeenCalledWith({ id: 1, login: 'octocat' }));
    expect(mocks.syncBackendData).toHaveBeenCalledOnce();
    expect(mocks.store.setGitHubToken).toHaveBeenCalledWith('ghp_restored');
  });
});

describe('LoginScreen 后端 URL 预填', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.configuredBackendUrl = null;
  });

  it('桌面端 file:// origin 不预填无效地址', async () => {
    vi.stubGlobal('location', { protocol: 'file:', origin: 'file://' } as unknown as Location);

    const { urlInput } = await enterBackendMode();

    expect(urlInput).toHaveValue('');
  });

  it('Web 部署时预填同源地址', async () => {
    vi.stubGlobal('location', { protocol: 'https:', origin: 'https://app.example.com' } as unknown as Location);

    const { urlInput } = await enterBackendMode();

    expect(urlInput).toHaveValue('https://app.example.com');
  });

  it('记住的后端地址优先于同源地址', async () => {
    mocks.configuredBackendUrl = 'https://stored.example/api';

    const { urlInput } = await enterBackendMode();

    expect(urlInput).toHaveValue('https://stored.example');
  });
});
