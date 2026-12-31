import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StarAnalyticsDrawer } from './StarAnalyticsDrawer';
import { RepositoryGraphModal } from './RepositoryGraphModal';
import { LocalRulesModal } from './LocalRulesModal';
import { useAppStore } from '../store/useAppStore';

vi.mock('../store/useAppStore', async (importOriginal) => importOriginal());
vi.mock('../i18n/useT', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

describe('Repository insights & rules modals', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAppStore.setState({
      customCategories: [{ id: 'cat-dev', name: 'DevTools', icon: 'Wrench', keywords: [], isCustom: true }],
      hiddenDefaultCategoryIds: [],
      defaultCategoryOverrides: {},
      releaseSubscriptions: new Set(),
      repositories: [
        {
          id: 1,
          name: 'ts-tool',
          full_name: 'org/ts-tool',
          description: 'TypeScript CLI',
          html_url: 'https://github.com/org/ts-tool',
          stargazers_count: 100,
          forks_count: 10,
          forks: 10,
          language: 'TypeScript',
          topics: ['cli'],
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          pushed_at: '2026-12-01T00:00:00Z',
          owner: { login: 'org', avatar_url: '' },
          archived: true,
        },
      ],
    });
  });

  it('renders star analytics overview and hygiene tab', () => {
    render(<StarAnalyticsDrawer isOpen onClose={vi.fn()} />);
    expect(screen.getByText('starAnalytics.title')).toBeTruthy();
    expect(screen.getByText('TypeScript')).toBeTruthy();
    fireEvent.click(screen.getByText(/starAnalytics\.tab-hygiene/));
    expect(screen.getByText('org/ts-tool')).toBeTruthy();
  });

  it('renders star graph SVG nodes and edges', () => {
    render(<RepositoryGraphModal isOpen onClose={vi.fn()} />);
    expect(document.querySelector('svg')).not.toBeNull();
    expect(screen.getByText(/starGraph\.nodes-count/)).toBeTruthy();
  });

  it('adds, previews, applies, and undoes a local auto rule', () => {
    render(<LocalRulesModal isOpen onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('localRules.rule-name-placeholder'), {
      target: { value: 'Tag TS' },
    });
    fireEvent.change(screen.getByPlaceholderText('localRules.condition-value-placeholder'), {
      target: { value: 'TypeScript' },
    });
    fireEvent.change(screen.getByPlaceholderText('localRules.add-tags-placeholder'), {
      target: { value: 'ts-auto' },
    });
    fireEvent.click(screen.getByText('localRules.add-rule'));
    expect(screen.getByText('Tag TS')).toBeTruthy();

    fireEvent.click(screen.getByText('localRules.apply'));
    expect(useAppStore.getState().repositories[0].custom_tags).toEqual(['ts-auto']);

    fireEvent.click(screen.getByText('localRules.undo'));
    expect(useAppStore.getState().repositories[0].custom_tags).toBeUndefined();
  });
});
