import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { AheadForkExplorerModal } from './AheadForkExplorerModal';
import type { ForkRepo } from '../types';

vi.mock('../store/useAppStore', () => ({
  useAppStore: (selector: (s: unknown) => unknown) =>
    selector({ githubToken: 'ghp_test' }),
}));

vi.mock('../i18n/useT', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

vi.mock('../services/githubApiFactory', () => ({
  createGitHubApiService: () => ({
    getRepositoryForks: vi.fn().mockResolvedValue([
      {
        id: 201,
        name: 'demo',
        full_name: 'alice/demo',
        description: 'Active fork',
        html_url: 'https://github.com/alice/demo',
        stargazers_count: 42,
        forks_count: 3,
        forks: 3,
        language: 'TypeScript',
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2026-12-30T00:00:00Z',
        pushed_at: '2026-12-30T00:00:00Z',
        default_branch: 'main',
        archived: false,
        fork: true,
        owner: { login: 'alice', avatar_url: '' },
        topics: [],
      },
    ]),
    compareBranches: vi.fn().mockResolvedValue({
      ahead_by: 5,
      behind_by: 1,
      total_commits: 5,
      html_url: 'https://github.com/org/demo/compare/main...alice:main',
      commits: [
        {
          sha: 'abcdef1234567890',
          html_url: 'https://github.com/alice/demo/commit/abcdef1',
          commit: { message: 'feat: add streaming mode', author: { name: 'Alice', date: '2026-12-30T00:00:00Z' } },
        },
      ],
    }),
  }),
}));

const sampleFork: ForkRepo = {
  id: 100,
  name: 'demo',
  full_name: 'me/demo',
  fork: true,
  description: 'my fork',
  html_url: 'https://github.com/me/demo',
  stargazers_count: 1,
  forks_count: 0,
  forks: 0,
  language: 'TypeScript',
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  pushed_at: '2026-12-01T00:00:00Z',
  default_branch: 'main',
  owner: { login: 'me', avatar_url: '' },
  source: {
    id: 1,
    full_name: 'org/demo',
    name: 'demo',
    description: 'upstream',
    html_url: 'https://github.com/org/demo',
    stargazers_count: 100,
    forks_count: 20,
    updated_at: '2025-01-01T00:00:00Z',
    archived: true,
    owner: { login: 'org', avatar_url: '' },
  },
};

describe('AheadForkExplorerModal', () => {
  it('loads ahead forks, displays ahead/behind badge and relay status', async () => {
    render(<AheadForkExplorerModal isOpen onClose={vi.fn()} targetFork={sampleFork} />);
    await waitFor(() => {
      expect(screen.getByText('alice/demo')).toBeTruthy();
    });
    expect(screen.getByText('+5 / -1')).toBeTruthy();
    expect(screen.getByText('aheadForks.relay-badge')).toBeTruthy();
    expect(screen.getByText(/feat: add streaming mode/)).toBeTruthy();
  });
});
