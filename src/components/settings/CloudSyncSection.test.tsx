import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CloudSyncSection } from './CloudSyncSection';
import { useAppStore } from '../../store/useAppStore';

vi.mock('../../store/useAppStore', async (importOriginal) => importOriginal());

vi.mock('../../i18n/useT', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

describe('CloudSyncSection', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAppStore.setState({
      isAuthenticated: true,
      githubToken: 'ghp_test',
      user: { id: 1, login: 'octocat', name: 'Octo', avatar_url: '', email: null },
      repositories: [],
      customCategories: [],
      releaseSubscriptions: new Set(),
    });
  });

  it('renders workspace snapshot v2.0 and secret gist sync controls', () => {
    render(<CloudSyncSection />);
    expect(screen.getByText('cloudSync.section-title')).toBeTruthy();
    expect(screen.getByText('cloudSync.export-v2')).toBeTruthy();
    expect(screen.getByText('cloudSync.restore-v2')).toBeTruthy();
    expect(screen.getByText('gistSync.create-and-bind')).toBeTruthy();
    expect(screen.getByText('gistSync.bind-existing')).toBeTruthy();
  });

  it('shows bound actions when a manifest gist config is stored locally', () => {
    window.localStorage.setItem(
      'gsm:gist-sync-config:octocat',
      JSON.stringify({
        manifestGistId: 'aabbccdd11223344',
        ownerLogin: 'octocat',
        requiresInitialPull: false,
        encryptionEnabled: false,
        lastSyncedAt: '2026-12-31T00:00:00Z',
        lastManifestUpdatedAt: '2026-12-31T00:00:00Z',
        modules: {
          settings: { gistId: '1', hash: 'h', updatedAt: null, lastSyncedAt: null, fileNames: [], encrypted: false, compressed: false, itemCount: 0 },
          annotations: { gistId: '2', hash: 'h', updatedAt: null, lastSyncedAt: null, fileNames: [], encrypted: false, compressed: false, itemCount: 0 },
          aiAnalysis: { gistId: '3', hash: 'h', updatedAt: null, lastSyncedAt: null, fileNames: [], encrypted: false, compressed: false, itemCount: 0 },
        },
      }),
    );

    render(<CloudSyncSection />);
    expect(screen.getByText('gistSync.bound')).toBeTruthy();
    expect(screen.getByText('gistSync.push')).toBeTruthy();
    expect(screen.getByText('gistSync.pull-preview')).toBeTruthy();
    expect(screen.getByText('gistSync.unbind')).toBeTruthy();
  });

  it('exports v2.0 JSON snapshot when clicking Export v2.0', () => {
    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<CloudSyncSection />);
    fireEvent.click(screen.getByText('cloudSync.export-v2'));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');

    clickSpy.mockRestore();
    vi.unstubAllGlobals();
  });
});
