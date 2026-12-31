import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FollowingRadarModal } from './FollowingRadarModal';

vi.mock('../i18n/useT', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

vi.mock('../features/discovery/hooks/useFollowingRadar', () => ({
  useFollowingRadar: () => ({
    repos: [
      {
        id: 1,
        name: 'vite',
        full_name: 'vitejs/vite',
        description: 'Next generation frontend tooling',
        html_url: 'https://github.com/vitejs/vite',
        stargazers_count: 70000,
        forks_count: 6000,
        forks: 6000,
        language: 'TypeScript',
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2026-12-30T00:00:00Z',
        pushed_at: '2026-12-30T00:00:00Z',
        owner: { login: 'vitejs', avatar_url: '' },
        topics: [],
        rank: 1,
        channel: 'trending',
        platform: 'All',
        followingRadar: {
          resonanceCount: 2,
          latestStarredAt: '2026-12-30T00:00:00Z',
          stargazers: [
            { login: 'alice', avatar_url: 'https://avatars.githubusercontent.com/u/1', starred_at: '2026-12-30T00:00:00Z' },
            { login: 'bob', avatar_url: 'https://avatars.githubusercontent.com/u/2', starred_at: '2026-12-29T00:00:00Z' },
          ],
        },
      },
    ],
    followedCount: 10,
    budgetExhausted: false,
    isLoading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));

describe('FollowingRadarModal', () => {
  it('renders radar repositories with resonance count and stargazer avatars', () => {
    render(<FollowingRadarModal isOpen onClose={vi.fn()} />);
    expect(screen.getByText('vitejs/vite')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByText('bob')).toBeTruthy();
    expect(screen.getByText(/followingRadar\.resonance-count/)).toBeTruthy();
    const img = screen.getByAltText('alice') as HTMLImageElement;
    expect(img.src).toBe('https://avatars.githubusercontent.com/u/1');
    expect(img.getAttribute('loading')).toBe('lazy');
  });
});
