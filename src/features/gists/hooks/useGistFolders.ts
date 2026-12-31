import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Gist, GistFolder } from '../../../types';
import {
  computeFolderSnippetCounts,
  flattenFolderTreeOptions,
  normalizeFolderName,
  removeFolderAndReassign,
  sanitizeFolders,
} from '../../../utils/gistFolderUtils';

interface StoredGistFoldersState {
  folders: GistFolder[];
  snippetFolderMap: Record<string, string>;
}

const STORAGE_PREFIX = 'gsm:gist-folders:';

function getStorageKey(login: string | null | undefined): string {
  return `${STORAGE_PREFIX}${(login || 'default').toLowerCase()}`;
}

export function readStoredGistFolders(login: string | null | undefined): StoredGistFoldersState {
  try {
    const raw = window.localStorage.getItem(getStorageKey(login));
    if (!raw) return { folders: [], snippetFolderMap: {} };
    const parsed = JSON.parse(raw) as Partial<StoredGistFoldersState>;
    const folders = sanitizeFolders(Array.isArray(parsed.folders) ? parsed.folders : []);
    const snippetFolderMap =
      parsed.snippetFolderMap && typeof parsed.snippetFolderMap === 'object'
        ? parsed.snippetFolderMap
        : {};
    return { folders, snippetFolderMap };
  } catch {
    return { folders: [], snippetFolderMap: {} };
  }
}

function writeStoredGistFolders(
  login: string | null | undefined,
  state: StoredGistFoldersState,
): void {
  try {
    window.localStorage.setItem(getStorageKey(login), JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function useGistFolders(login: string | null | undefined, gists: readonly Gist[]) {
  const [state, setState] = useState<StoredGistFoldersState>(() => readStoredGistFolders(login));
  const [lastLogin, setLastLogin] = useState(login);

  useEffect(() => {
    if (lastLogin !== login) {
      setLastLogin(login);
      setState(readStoredGistFolders(login));
    }
  }, [lastLogin, login]);

  const update = useCallback(
    (updater: (prev: StoredGistFoldersState) => StoredGistFoldersState) => {
      setState((prev) => {
        const next = updater(prev);
        writeStoredGistFolders(login, next);
        return next;
      });
    },
    [login],
  );

  const createFolder = useCallback(
    (rawName: string, parentId: string | null = null): GistFolder | null => {
      const name = normalizeFolderName(rawName);
      if (!name) return null;
      const now = new Date().toISOString();
      const folder: GistFolder = {
        id: `gf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        parentId,
        sortOrder: state.folders.length,
        createdAt: now,
        updatedAt: now,
      };
      update((prev) => ({
        ...prev,
        folders: sanitizeFolders([...prev.folders, folder]),
      }));
      return folder;
    },
    [state.folders.length, update],
  );

  const deleteFolder = useCallback(
    (folderId: string) => {
      update((prev) => {
        const result = removeFolderAndReassign(folderId, prev.folders, prev.snippetFolderMap);
        return {
          folders: result.folders,
          snippetFolderMap: result.snippetFolderMap,
        };
      });
    },
    [update],
  );

  const assignGistToFolder = useCallback(
    (gistId: string, folderId: string | null) => {
      update((prev) => {
        const nextMap = { ...prev.snippetFolderMap };
        if (!folderId) {
          delete nextMap[gistId];
        } else {
          nextMap[gistId] = folderId;
        }
        return { ...prev, snippetFolderMap: nextMap };
      });
    },
    [update],
  );

  const flatOptions = useMemo(() => flattenFolderTreeOptions(state.folders), [state.folders]);
  const counts = useMemo(
    () => computeFolderSnippetCounts(gists, state.folders, state.snippetFolderMap),
    [gists, state.folders, state.snippetFolderMap],
  );

  return {
    folders: state.folders,
    snippetFolderMap: state.snippetFolderMap,
    flatOptions,
    counts,
    createFolder,
    deleteFolder,
    assignGistToFolder,
  };
}
