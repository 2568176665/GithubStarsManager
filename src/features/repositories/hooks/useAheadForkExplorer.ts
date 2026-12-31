import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import { createGitHubApiService } from '../../../services/githubApiFactory';
import {
  assessCommunityRelay,
  buildGitHubCompareUrl,
  filterEmptyShellForks,
  toAheadForkRepoSummary,
  type AheadForkItem,
} from '../application/aheadForkExplorer';
import type { ForkRepo } from '../../../types';

export function useAheadForkExplorer(
  isOpen: boolean,
  targetFork: ForkRepo | null,
  hideEmptyShells: boolean,
) {
  const githubToken = useAppStore((state) => state.githubToken);
  const baseFullName =
    targetFork?.source?.full_name || targetFork?.parent?.full_name || targetFork?.full_name || '';
  const baseOwner = baseFullName.split('/')[0] || '';
  const baseRepo = baseFullName.split('/')[1] || '';

  const [items, setItems] = useState<AheadForkItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAheadForks = useCallback(async () => {
    if (!githubToken || !baseOwner || !baseRepo) return;
    setIsLoading(true);
    setError(null);
    try {
      const api = createGitHubApiService(githubToken);
      const rawForks = await api.getRepositoryForks(baseOwner, baseRepo, {
        sort: 'stargazers',
        perPage: 15,
      });
      const baseSummary = targetFork?.source
        ? {
            archived: Boolean(targetFork.source.archived),
            pushed_at: targetFork.source.updated_at,
            default_branch: targetFork.default_branch || 'main',
          }
        : {
            archived: false,
            pushed_at: null,
            default_branch: targetFork?.default_branch || 'main',
          };

      const filteredShells = hideEmptyShells
        ? filterEmptyShellForks(rawForks).candidates
        : rawForks;
      const candidates = filteredShells.slice(0, 8);
      const nextItems: AheadForkItem[] = await Promise.all(
        candidates.map(async (forkRepo): Promise<AheadForkItem> => {
          const summary = toAheadForkRepoSummary(forkRepo);
          const baseBranch = baseSummary.default_branch;
          const compareHead = `${forkRepo.owner.login}:${summary.default_branch}`;
          try {
            const compare = await api.compareBranches(baseOwner, baseRepo, baseBranch, compareHead);
            const aheadBy = compare.ahead_by ?? 0;
            const behindBy = compare.behind_by ?? 0;
            const commits = (compare.commits ?? [])
              .slice(-5)
              .reverse()
              .map((commit) => {
                const message = commit.commit?.message ?? '';
                return {
                  sha: commit.sha,
                  shortSha: commit.sha.slice(0, 7),
                  message,
                  firstLine: message.split(/\r?\n/)[0] || '',
                  authorName: commit.commit?.author?.name ?? '',
                  date: commit.commit?.author?.date ?? '',
                  htmlUrl: commit.html_url ?? '',
                };
              });
            const relay = assessCommunityRelay(baseSummary, {
              archived: summary.archived,
              pushed_at: summary.pushed_at,
              stargazers_count: summary.stargazers_count,
              aheadBy,
            });
            return {
              id: summary.id,
              repo: summary,
              compareStatus: 'ready',
              aheadBy,
              behindBy,
              totalCommits: compare.total_commits ?? aheadBy,
              headSha: commits[0]?.sha ?? '',
              baseSha: '',
              compareHtmlUrl:
                compare.html_url ||
                buildGitHubCompareUrl(
                  baseOwner,
                  baseRepo,
                  baseBranch,
                  summary.owner.login,
                  summary.default_branch,
                ),
              baseline: null,
              commits,
              relay,
            };
          } catch (err) {
            return {
              id: summary.id,
              repo: summary,
              compareStatus: 'error',
              compareError: err instanceof Error ? err.message : String(err),
              aheadBy: 0,
              behindBy: 0,
              totalCommits: 0,
              headSha: '',
              baseSha: '',
              compareHtmlUrl: buildGitHubCompareUrl(
                baseOwner,
                baseRepo,
                baseBranch,
                summary.owner.login,
                summary.default_branch,
              ),
              baseline: null,
              commits: [],
              relay: { isRelay: false, reasons: [] },
            };
          }
        }),
      );
      setItems(nextItems);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  }, [baseOwner, baseRepo, githubToken, hideEmptyShells, targetFork]);

  useEffect(() => {
    if (isOpen && targetFork) {
      void loadAheadForks();
    }
  }, [isOpen, targetFork, loadAheadForks]);

  return {
    baseFullName,
    baseOwner,
    items,
    isLoading,
    error,
    reload: loadAheadForks,
  };
}
