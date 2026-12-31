import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import { createGitHubApiService } from '../../../services/githubApiFactory';
import type { GitHubNotificationThread } from '../../../types';
import { countUnreadNotifications } from '../application/watchInboxFilters';

export function useWatchInbox(isOpen: boolean) {
  const githubToken = useAppStore((state) => state.githubToken);
  const isAuthenticated = useAppStore((state) => state.isAuthenticated);

  const [threads, setThreads] = useState<GitHubNotificationThread[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

  const refresh = useCallback(
    async (includeRead = true) => {
      if (!githubToken || !isAuthenticated) return;
      setIsLoading(true);
      setError(null);
      try {
        const api = createGitHubApiService(githubToken);
        const { threads: fetched } = await api.getNotifications({
          all: includeRead,
          perPage: 50,
        });
        setThreads(fetched);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setIsLoading(false);
      }
    },
    [githubToken, isAuthenticated],
  );

  useEffect(() => {
    if (isOpen && threads.length === 0) {
      void refresh(true);
    }
  }, [isOpen, refresh, threads.length]);

  const markAsRead = useCallback(
    async (threadId: string) => {
      if (!githubToken) return;
      setBusyIds((prev) => new Set(prev).add(threadId));
      try {
        const api = createGitHubApiService(githubToken);
        await api.markNotificationThreadRead(threadId);
        setThreads((prev) =>
          prev.map((item) => (item.id === threadId ? { ...item, unread: false } : item)),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(threadId);
          return next;
        });
      }
    },
    [githubToken],
  );

  const markAsDone = useCallback(
    async (threadId: string) => {
      if (!githubToken) return;
      setBusyIds((prev) => new Set(prev).add(threadId));
      try {
        const api = createGitHubApiService(githubToken);
        await api.markNotificationThreadDone(threadId);
        setThreads((prev) => prev.filter((item) => item.id !== threadId));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(threadId);
          return next;
        });
      }
    },
    [githubToken],
  );

  const unreadCount = countUnreadNotifications(threads);

  return {
    threads,
    unreadCount,
    isLoading,
    error,
    busyIds,
    refresh,
    markAsRead,
    markAsDone,
  };
}
