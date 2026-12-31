import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import { createGitHubApiService } from '../../../services/githubApiFactory';
import {
  syncFollowingRadarChannel,
  type FollowingRadarDiscoveryRepo,
} from '../../../services/followingRadarService';
import type { FollowingRadarSortBy, FollowingRadarWindowDays } from '../../../types';

export function useFollowingRadar(
  isOpen: boolean,
  windowDays: FollowingRadarWindowDays,
  sortBy: FollowingRadarSortBy,
) {
  const githubToken = useAppStore((state) => state.githubToken);
  const userLogin = useAppStore((state) => state.user?.login ?? 'default');

  const [repos, setRepos] = useState<FollowingRadarDiscoveryRepo[]>([]);
  const [followedCount, setFollowedCount] = useState(0);
  const [budgetExhausted, setBudgetExhausted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (forceRefresh = false) => {
      if (!githubToken) return;
      setIsLoading(true);
      setError(null);
      try {
        const api = createGitHubApiService(githubToken);
        const result = await syncFollowingRadarChannel(api, {
          windowDays,
          sortBy,
          profileId: userLogin,
          forceRefresh,
          requestBudget: 20,
        });
        setRepos(result.repos);
        setFollowedCount(result.followedCount);
        setBudgetExhausted(result.budgetExhausted);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setIsLoading(false);
      }
    },
    [githubToken, sortBy, userLogin, windowDays],
  );

  useEffect(() => {
    if (isOpen) {
      void load(false);
    }
  }, [isOpen, load]);

  return {
    repos,
    followedCount,
    budgetExhausted,
    isLoading,
    error,
    refresh: () => void load(true),
  };
}
