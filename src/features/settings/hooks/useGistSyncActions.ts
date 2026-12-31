import { useCallback, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useT } from '../../../i18n/useT';
import { useAppStore } from '../../../store/useAppStore';
import { useOptionalDialog } from '../../../hooks/useDialog';
import { useUserFacingError } from '../../../utils/userFacingError';
import { createGitHubApiService } from '../../../services/githubApiFactory';
import type { GistSyncConfig, GistSyncModuleKey, GistSyncModuleMeta } from '../../../types';
import {
  buildGistSyncRestorePatch,
  extractAiAnalysisModulePayload,
  extractAnnotationsModulePayload,
  type GistSyncRestoreOptions,
} from '../application/gistSyncSchema';
import {
  bindExistingManifestGist,
  bootstrapGistSync,
  classifyGistApiError,
  inspectRemoteGistSync,
  pushGistSync,
  type GistSyncError,
  type RemoteGistSyncInspection,
} from '../application/gistSyncService';

const STORAGE_KEY_PREFIX = 'gsm:gist-sync-config:';

function createEmptyModuleMeta(): GistSyncModuleMeta {
  return {
    gistId: null,
    hash: null,
    updatedAt: null,
    lastSyncedAt: null,
    fileNames: [],
    encrypted: false,
    compressed: false,
    itemCount: 0,
  };
}

export function createDefaultGistSyncConfig(): GistSyncConfig {
  return {
    manifestGistId: null,
    ownerLogin: null,
    requiresInitialPull: false,
    encryptionEnabled: false,
    lastSyncedAt: null,
    lastManifestUpdatedAt: null,
    modules: {
      settings: createEmptyModuleMeta(),
      annotations: createEmptyModuleMeta(),
      aiAnalysis: createEmptyModuleMeta(),
    },
  };
}

function getStorageKey(login: string | null): string {
  return `${STORAGE_KEY_PREFIX}${(login || 'default').toLowerCase()}`;
}

export function readStoredGistSyncConfig(login: string | null): GistSyncConfig {
  try {
    const raw = window.localStorage.getItem(getStorageKey(login));
    if (!raw) return createDefaultGistSyncConfig();
    const parsed = JSON.parse(raw) as Partial<GistSyncConfig>;
    const base = createDefaultGistSyncConfig();
    const modules: Record<GistSyncModuleKey, GistSyncModuleMeta> = {
      settings: { ...base.modules.settings, ...(parsed.modules?.settings ?? {}) },
      annotations: { ...base.modules.annotations, ...(parsed.modules?.annotations ?? {}) },
      aiAnalysis: { ...base.modules.aiAnalysis, ...(parsed.modules?.aiAnalysis ?? {}) },
    };
    return {
      ...base,
      ...parsed,
      modules,
    };
  } catch {
    return createDefaultGistSyncConfig();
  }
}

function writeStoredGistSyncConfig(login: string | null, config: GistSyncConfig): void {
  try {
    window.localStorage.setItem(getStorageKey(login), JSON.stringify(config));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export interface GistSyncLocalStats {
  customCategoryCount: number;
  releaseSubscriptionCount: number;
  annotatedRepoCount: number;
  aiAnalyzedRepoCount: number;
}

function formatGistSyncError(
  error: GistSyncError,
  t: ReturnType<typeof useT>,
  resolveError: (err: unknown) => string,
): string {
  switch (error.code) {
    case 'invalid_gist_id':
      return t('gistSync.error-invalid-gist-id');
    case 'missing_gist_scope':
      return t('gistSync.error-missing-gist-scope');
    case 'not_found':
      return t('gistSync.error-not-found');
    case 'not_owner':
      return t('gistSync.error-not-owner');
    case 'not_secret':
      return t('gistSync.error-not-secret');
    case 'invalid_manifest':
      return t('gistSync.error-invalid-manifest');
    case 'corrupted_module':
      return t('gistSync.error-corrupted-module');
    case 'missing_shard':
      return t('gistSync.error-missing-shard');
    case 'passphrase_required':
      return t('gistSync.error-passphrase-required');
    case 'decryption_failed':
      return t('gistSync.error-decryption-failed');
    case 'crypto_unavailable':
      return t('gistSync.error-crypto-unavailable');
    case 'pull_required':
      return t('gistSync.error-pull-required');
    case 'conflict':
      return t('gistSync.error-conflict');
    default:
      return resolveError(error);
  }
}

export const useGistSyncActions = () => {
  const t = useT('settings');
  const resolveError = useUserFacingError();
  const dialog = useOptionalDialog();
  const toast = useCallback(
    (message: string, type: 'success' | 'error' | 'info' | 'warning' = 'info') => {
      dialog?.toast(message, type);
    },
    [dialog],
  );
  const confirm = useCallback(
    async (
      title: string,
      message: string,
      options?: { confirmText?: string; type?: 'danger' | 'warning' | 'info' },
    ) => {
      if (!dialog) return true;
      return dialog.confirm(title, message, options);
    },
    [dialog],
  );

  const storeSnapshot = useAppStore(
    useShallow((state) => ({
      isAuthenticated: state.isAuthenticated,
      githubToken: state.githubToken,
      ownerLogin: state.user?.login ?? null,
      repositories: state.repositories,
      customCategories: state.customCategories,
      releaseSubscriptions: state.releaseSubscriptions,
    })),
  );

  const [config, setConfig] = useState<GistSyncConfig>(() =>
    readStoredGistSyncConfig(storeSnapshot.ownerLogin),
  );
  const [passphrase, setPassphrase] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [isBinding, setIsBinding] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [pendingInspection, setPendingInspection] = useState<RemoteGistSyncInspection | null>(null);

  const lastOwnerRef = useRef(storeSnapshot.ownerLogin);
  if (lastOwnerRef.current !== storeSnapshot.ownerLogin) {
    lastOwnerRef.current = storeSnapshot.ownerLogin;
    const nextCfg = readStoredGistSyncConfig(storeSnapshot.ownerLogin);
    setConfig(nextCfg);
    setPendingInspection(null);
    setLastError(null);
  }

  const persistConfig = useCallback(
    (next: GistSyncConfig) => {
      setConfig(next);
      writeStoredGistSyncConfig(storeSnapshot.ownerLogin, next);
    },
    [storeSnapshot.ownerLogin],
  );

  const isBound = Boolean(config.manifestGistId);
  const isOwnerMismatch = Boolean(
    isBound &&
      config.ownerLogin &&
      storeSnapshot.ownerLogin &&
      config.ownerLogin.toLowerCase() !== storeSnapshot.ownerLogin.toLowerCase(),
  );

  const localStats = useMemo<GistSyncLocalStats>(() => {
    const annotations = extractAnnotationsModulePayload(storeSnapshot.repositories);
    const aiAnalysis = extractAiAnalysisModulePayload(storeSnapshot.repositories);
    return {
      customCategoryCount: storeSnapshot.customCategories.length,
      releaseSubscriptionCount: storeSnapshot.releaseSubscriptions.size,
      annotatedRepoCount: annotations.items.length,
      aiAnalyzedRepoCount: aiAnalysis.items.length,
    };
  }, [
    storeSnapshot.customCategories.length,
    storeSnapshot.releaseSubscriptions.size,
    storeSnapshot.repositories,
  ]);

  const setEncryptionEnabled = useCallback(
    (enabled: boolean) => {
      persistConfig({ ...config, encryptionEnabled: enabled });
    },
    [config, persistConfig],
  );

  const getClient = useCallback(() => {
    const { githubToken, user } = useAppStore.getState();
    if (!githubToken || !user?.login) {
      throw new Error(t('gistSync.error-auth-required'));
    }
    return { client: createGitHubApiService(githubToken), ownerLogin: user.login };
  }, [t]);

  const reportError = useCallback(
    (err: unknown) => {
      const classified = classifyGistApiError(err);
      const message = formatGistSyncError(classified, t, resolveError);
      setLastError(message);
      toast(message, 'error');
    },
    [resolveError, t, toast],
  );

  const createAndBind = useCallback(async (): Promise<boolean> => {
    if (config.encryptionEnabled && !passphrase.trim()) {
      const msg = t('gistSync.error-passphrase-required');
      setLastError(msg);
      toast(msg, 'warning');
      return false;
    }
    setIsCreating(true);
    setLastError(null);
    try {
      const { client, ownerLogin } = getClient();
      const nextConfig = await bootstrapGistSync(client, useAppStore.getState(), ownerLogin, {
        passphrase: config.encryptionEnabled ? passphrase.trim() : undefined,
      });
      persistConfig(nextConfig);
      setPendingInspection(null);
      toast(t('gistSync.created-success'), 'success');
      return true;
    } catch (err) {
      reportError(err);
      return false;
    } finally {
      setIsCreating(false);
    }
  }, [config.encryptionEnabled, getClient, passphrase, persistConfig, reportError, t, toast]);

  const bindManifest = useCallback(
    async (gistIdInput: string): Promise<boolean> => {
      setIsBinding(true);
      setLastError(null);
      try {
        const { client, ownerLogin } = getClient();
        const bound = await bindExistingManifestGist(client, gistIdInput, ownerLogin);
        persistConfig(bound);
        setPendingInspection(null);
        toast(t('gistSync.bound-success'), 'success');
        return true;
      } catch (err) {
        reportError(err);
        return false;
      } finally {
        setIsBinding(false);
      }
    },
    [getClient, persistConfig, reportError, t, toast],
  );

  const unbind = useCallback(async (): Promise<boolean> => {
    const ok = await confirm(t('gistSync.unbind-title'), t('gistSync.unbind-message'), {
      type: 'warning',
    });
    if (!ok) return false;
    persistConfig(createDefaultGistSyncConfig());
    setPendingInspection(null);
    setLastError(null);
    toast(t('gistSync.unbound-success'), 'info');
    return true;
  }, [confirm, persistConfig, t, toast]);

  const push = useCallback(async (): Promise<boolean> => {
    if (!config.manifestGistId) return false;
    if (config.encryptionEnabled && !passphrase.trim()) {
      const msg = t('gistSync.error-passphrase-required');
      setLastError(msg);
      toast(msg, 'warning');
      return false;
    }
    setIsPushing(true);
    setLastError(null);
    try {
      const { client, ownerLogin } = getClient();
      const result = await pushGistSync(client, useAppStore.getState(), config, ownerLogin, {
        passphrase: config.encryptionEnabled ? passphrase.trim() : undefined,
      });
      persistConfig(result.config);
      toast(
        t('gistSync.push-success', {
          updated: result.updatedModules.length,
          skipped: result.skippedModules.length,
        }),
        'success',
      );
      return true;
    } catch (err) {
      reportError(err);
      return false;
    } finally {
      setIsPushing(false);
    }
  }, [config, getClient, passphrase, persistConfig, reportError, t, toast]);

  const preparePull = useCallback(async (): Promise<RemoteGistSyncInspection | null> => {
    if (!config.manifestGistId) return null;
    setIsPulling(true);
    setLastError(null);
    try {
      const { client, ownerLogin } = getClient();
      const inspection = await inspectRemoteGistSync(client, config, ownerLogin, {
        passphrase: passphrase.trim() || undefined,
      });
      setPendingInspection(inspection);
      return inspection;
    } catch (err) {
      reportError(err);
      return null;
    } finally {
      setIsPulling(false);
    }
  }, [config, getClient, passphrase, reportError]);

  const cancelPull = useCallback(() => {
    setPendingInspection(null);
  }, []);

  const confirmRestore = useCallback(
    async (options: GistSyncRestoreOptions = {}): Promise<boolean> => {
      if (!pendingInspection) return false;
      setIsRestoring(true);
      setLastError(null);
      try {
        const patch = buildGistSyncRestorePatch(
          useAppStore.getState(),
          pendingInspection.bundle,
          options,
        );
        useAppStore.setState(patch);
        persistConfig(pendingInspection.nextConfig);
        setPendingInspection(null);
        toast(t('gistSync.restore-success'), 'success');
        return true;
      } catch (err) {
        reportError(err);
        return false;
      } finally {
        setIsRestoring(false);
      }
    },
    [pendingInspection, persistConfig, reportError, t, toast],
  );

  return {
    isAuthenticated: storeSnapshot.isAuthenticated,
    ownerLogin: storeSnapshot.ownerLogin,
    config,
    isBound,
    isOwnerMismatch,
    localStats,
    passphrase,
    setPassphrase,
    setEncryptionEnabled,
    isCreating,
    isBinding,
    isPushing,
    isPulling,
    isRestoring,
    isBusy: isCreating || isBinding || isPushing || isPulling || isRestoring,
    lastError,
    clearError: () => setLastError(null),
    pendingInspection,
    createAndBind,
    bindManifest,
    unbind,
    push,
    preparePull,
    cancelPull,
    confirmRestore,
  };
};
