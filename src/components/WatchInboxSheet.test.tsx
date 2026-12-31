import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WatchInboxSheet } from './WatchInboxSheet';
import type { GitHubNotificationThread } from '../types';

vi.mock('../i18n/useT', () => ({
  useT: () => (key: string) => key,
}));

const sampleThreads: GitHubNotificationThread[] = [
  {
    id: 'n1',
    unread: true,
    reason: 'security_alert',
    updated_at: '2026-12-30T10:00:00Z',
    last_read_at: null,
    url: 'https://api.github.com/notifications/threads/n1',
    subject: { title: 'Bump lodash to 4.17.21', url: null, latest_comment_url: null, type: 'RepositoryVulnerabilityAlert' },
    repository: { id: 1, name: 'web', full_name: 'org/web', html_url: 'https://github.com/org/web' },
  },
  {
    id: 'n2',
    unread: false,
    reason: 'subscribed',
    updated_at: '2026-12-29T10:00:00Z',
    last_read_at: '2026-12-29T11:00:00Z',
    url: 'https://api.github.com/notifications/threads/n2',
    subject: { title: 'Release v2.1.0', url: null, latest_comment_url: null, type: 'Release' },
    repository: { id: 2, name: 'cli', full_name: 'org/cli', html_url: 'https://github.com/org/cli' },
  },
];

describe('WatchInboxSheet', () => {
  it('filters unread by default and shows read items after switching to all', () => {
    const onMarkRead = vi.fn();
    render(
      <WatchInboxSheet
        isOpen
        onClose={vi.fn()}
        threads={sampleThreads}
        isLoading={false}
        error={null}
        busyIds={new Set()}
        onRefresh={vi.fn()}
        onMarkRead={onMarkRead}
        onMarkDone={vi.fn()}
      />,
    );

    expect(screen.getByText('Bump lodash to 4.17.21')).toBeTruthy();
    expect(screen.queryByText('Release v2.1.0')).toBeNull();

    fireEvent.click(screen.getByTitle('watchInbox.mark-read'));
    expect(onMarkRead).toHaveBeenCalledWith('n1');

    fireEvent.click(screen.getByText('watchInbox.filter-all'));
    expect(screen.getByText('Release v2.1.0')).toBeTruthy();
  });
});
