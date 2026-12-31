import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReleasePeriodicDigestDrawer } from './ReleasePeriodicDigestDrawer';
import { useAppStore } from '../store/useAppStore';

vi.mock('../store/useAppStore', async (importOriginal) => importOriginal());
vi.mock('../i18n/useT', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

describe('ReleasePeriodicDigestDrawer', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAppStore.setState({
      user: { id: 1, login: 'octocat', name: 'Octo', avatar_url: '', email: null },
      readReleases: new Set(),
      releases: [
        {
          id: 1,
          tag_name: 'v2.0.0',
          name: 'Major Security Fix',
          body: 'Fixed CVE-2026-1234 vulnerability and breaking change in API.',
          published_at: new Date().toISOString(),
          html_url: 'https://github.com/org/repo/releases/tag/v2.0.0',
          assets: [],
          repository: { id: 10, full_name: 'org/repo', name: 'repo' },
        },
      ],
    });
  });

  it('renders digest markdown highlighting security fixes and saves snapshot', () => {
    render(<ReleasePeriodicDigestDrawer isOpen onClose={vi.fn()} />);
    expect(screen.getByText('periodicDigest.title')).toBeTruthy();
    expect(screen.getByText(/CVE-2026-1234/)).toBeTruthy();

    fireEvent.click(screen.getByText('periodicDigest.generate'));
    expect(screen.getByText(/periodicDigest\.last-generated/)).toBeTruthy();
  });
});
