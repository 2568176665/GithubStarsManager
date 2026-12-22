import { backend } from './backendAdapter';
import { useAppStore } from '../store/useAppStore';
import { CLIENT_ONLY_REPOSITORY_FIELDS, mergeRepositoriesPreservingLocalMetadata } from '../utils/repositoryMerge';
import { normalizeAssetFilters } from '../utils/assetFilters';
import { logger } from './logger';
import type { Repository } from '../types';

// Prevent sync loops: when we pull data FROM backend and update store,
// the store subscription would trigger a push TO backend. This flag blocks that.
let _isSyncingFromBackend = false;
let _isSyncingFromBackendActive = false;

// Track store subscription for cleanup on restart
let _storeUnsubscribe: (() => void) | null = null;

// Prevent overlapping pushes to backend
let _isPushingToBackend = false;
let _pushPromise: Promise<boolean> | null = null;
// Queue a push if one is requested while a pull is in-flight
let _hasPendingPush = false;
// Track unsynced local edits so backend polling does not overwrite them.
let _hasPendingLocalChanges = false;

/**
 * Collections whose pull is deferred off the startup path. They are megabytes
 * large and only some views read them, so the first pull leaves them out; once
 * a collection is demanded every later pull (including the 30s poll) refreshes
 * it. A collection that was never demanded is never requested.
 */
type DeferredCollection = 'releases';
const _demandedCollections = new Set<DeferredCollection>();

// Debounce and max-wait timers for push-to-backend
let _debounceTimer: ReturnType<typeof setTimeout> | null = null;
let _maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
let _pendingChangeCount = 0;

const PUSH_DEBOUNCE_MS = 2000;
const PUSH_MAX_WAIT_MS = 15_000;
const PUSH_MAX_PENDING_CHANGES = 10;

function clearPushTimers(): void {
  if (_debounceTimer) {
    clearTimeout(_debounceTimer);
    _debounceTimer = null;
  }
  if (_maxWaitTimer) {
    clearTimeout(_maxWaitTimer);
    _maxWaitTimer = null;
  }
  _pendingChangeCount = 0;
}

function triggerDebouncedPush(): void {
  clearPushTimers();
  void syncToBackend();
}

// Polling timer for pull-from-backend
let _pollTimer: ReturnType<typeof setInterval> | null = null;

// Listener for visibility and window focus changes
let _visibilityListener: (() => void) | null = null;

// Polling interval in milliseconds. The Worker enforces a request budget, so
// polling only runs while the tab is visible and backs off to 30s per pull.
export const POLL_INTERVAL = 30000;
export const MIN_SYNC_ON_VISIBLE_INTERVAL = 10000;
let _lastSyncAttemptTime = -MIN_SYNC_ON_VISIBLE_INTERVAL;

function onVisibilityOrFocus(): void {
  if (typeof document !== 'undefined' && Boolean(document.hidden)) return;
  const now = Date.now();
  if (now - _lastSyncAttemptTime >= MIN_SYNC_ON_VISIBLE_INTERVAL) {
    _lastSyncAttemptTime = now;
    void syncFromBackend();
  }
}

// Last known backend data fingerprints — skip store update if unchanged
const _lastHash = {
  repos: '',
  releases: '',
  ai: '',
  webdav: '',
  embedding: '',
  vectorSearch: '',
  settings: '',
};

/**
 * Repository ids the client believes exist on the server. A push sends the full
 * upsert list plus the ids that vanished locally, so two open tabs union their
 * stars instead of deleting each other's.
 */
let _knownRemoteRepoIds: Set<number> = new Set();

/** Runtime-only banner code for a failed push; the banner owns the wording. */
function reportSyncFailure(reasons: unknown[]): void {
  const messages = reasons.map((reason) => reason instanceof Error ? reason.message : String(reason)).join(' ');
  const message = /\b401\b|unauthoriz/i.test(messages)
    ? 'unauthorized'
    : /API_SECRET_NOT_CONFIGURED|\b503\b/i.test(messages)
      ? 'api-secret-missing'
      : 'failed';
  useAppStore.getState().setSyncError(message);
}

// Track the current sync-from-backend promise so force sync can wait
let _syncPromise: Promise<void> | null = null;

/**
 * Wait for any current syncFromBackend pull to finish.
 */
export async function waitForInFlightSync(): Promise<void> {
  while (_syncPromise) {
    try {
      await _syncPromise;
    } catch {
      // swallow error so waiting callers continue
    }
  }
}

// Drain and clean up any in-flight sync before switching backend URL
if (typeof backend.registerBeforeInitHook === 'function') {
  backend.registerBeforeInitHook(async () => {
    await waitForInFlightSync();
    _hasPendingPush = false;
    _hasPendingLocalChanges = false;
    if (_debounceTimer) {
      clearTimeout(_debounceTimer);
      _debounceTimer = null;
    }
  });
}

/**
 * Reset all sync fingerprints. Must be called on logout so that the next
 * force sync (e.g. backend login restore) applies every shard regardless of
 * whether the backend data has changed since the last session.
 */
export function resetSyncHashes(): void {
  _lastHash.repos = '';
  _lastHash.releases = '';
  _lastHash.ai = '';
  _lastHash.webdav = '';
  _lastHash.embedding = '';
  _lastHash.vectorSearch = '';
  _lastHash.settings = '';
}

// Scratch buffer for zero-allocation finite number hashing (IEEE-754 float64 -> 2x uint32)
const _hashFloat64 = new Float64Array(1);
const _hashUint32 = new Uint32Array(_hashFloat64.buffer);

// Transient single-threaded accumulator state for streamHash (reset per call)
let _h1 = 0;
let _h2 = 0;
const _keyCacheRaw: Array<string[] | null> = [null, null, null, null];
const _keyCacheSorted: Array<string[] | null> = [null, null, null, null];
const _keyCacheIgnoredKeys: Array<ReadonlySet<string> | undefined | null> = [null, null, null, null];
let _keyCacheCursor = 0;

function mixHashInt(v: number): void {
  _h1 = Math.imul(_h1 ^ v, 0x01000193);
  _h2 = Math.imul(_h2 ^ ((v + 0x9e3779b9) | 0), 0x85ebca6b);
}

function mixHashString(str: string): void {
  let h1 = _h1;
  let h2 = _h2;
  const len = str.length;
  h1 = Math.imul(h1 ^ len, 0x01000193);
  h2 = Math.imul(h2 ^ ((len + 0x9e3779b9) | 0), 0x85ebca6b);
  let i = 0;
  const limit = len - 1;
  while (i < limit) {
    const pair = (str.charCodeAt(i) << 16) | str.charCodeAt(i + 1);
    h1 = Math.imul(h1 ^ pair, 0x01000193);
    h2 = Math.imul(h2 ^ ((pair + 0x9e3779b9) | 0), 0x85ebca6b);
    i += 2;
  }
  if (i < len) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ ((c + 0x9e3779b9) | 0), 0x85ebca6b);
  }
  _h1 = h1;
  _h2 = h2;
}

function getSortedHashKeys(rawKeys: string[], ignoredKeys?: ReadonlySet<string>): string[] {
  const len = rawKeys.length;
  for (let s = 0; s < 4; s++) {
    const cached = _keyCacheRaw[s];
    if (cached !== null && cached.length === len && _keyCacheIgnoredKeys[s] === ignoredKeys) {
      let match = true;
      for (let i = 0; i < len; i++) {
        if (cached[i] !== rawKeys[i]) {
          match = false;
          break;
        }
      }
      if (match) return _keyCacheSorted[s]!;
    }
  }

  let filtered: string[];
  if (ignoredKeys) {
    filtered = [];
    for (let i = 0; i < len; i++) {
      const k = rawKeys[i];
      if (!ignoredKeys.has(k)) filtered.push(k);
    }
  } else {
    filtered = rawKeys.slice();
  }
  if (filtered.length > 1) {
    filtered.sort();
  }
  _keyCacheRaw[_keyCacheCursor] = rawKeys;
  _keyCacheSorted[_keyCacheCursor] = filtered;
  _keyCacheIgnoredKeys[_keyCacheCursor] = ignoredKeys;
  _keyCacheCursor = (_keyCacheCursor + 1) & 3;
  return filtered;
}

// Only direct elements of the top-level repositories array drop client-only
// fields, matching the legacy stripLocalRepositoryFields projection.
function walkHashValue(
  value: unknown,
  ignoredKeys: ReadonlySet<string> | undefined,
  depth: number,
): void {
  if (value === null) {
    mixHashInt(0x4e);
    return;
  }

  const valueType = typeof value;
  if (valueType === 'string') {
    mixHashInt(0x53);
    mixHashString(value as string);
    return;
  }
  if (valueType === 'number') {
    const num = value as number;
    if (!Number.isFinite(num)) {
      mixHashInt(0x4e);
      return;
    }
    mixHashInt(0x44);
    _hashFloat64[0] = num === 0 ? 0 : num;
    mixHashInt(_hashUint32[0]);
    mixHashInt(_hashUint32[1]);
    return;
  }
  if (valueType === 'boolean') {
    mixHashInt(value ? 0x54 : 0x46);
    return;
  }
  if (valueType === 'undefined') {
    mixHashInt(0x55);
    return;
  }
  if (valueType === 'bigint') {
    mixHashInt(0x49);
    mixHashString((value as bigint).toString());
    return;
  }
  if (valueType !== 'object') {
    mixHashInt(0x55);
    return;
  }

  if (Array.isArray(value)) {
    mixHashInt(0x41);
    const len = value.length;
    mixHashInt(len);
    for (let i = 0; i < len; i++) {
      const item = value[i];
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
        mixHashInt(0x4e);
      } else {
        walkHashValue(item, ignoredKeys, depth + 1);
      }
    }
    mixHashInt(0x5d);
    return;
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      mixHashInt(0x4e);
    } else {
      mixHashInt(0x53);
      mixHashString(value.toISOString());
    }
    return;
  }

  mixHashInt(0x4f);
  const record = value as Record<string, unknown>;
  const sortedKeys = getSortedHashKeys(Object.keys(record), depth === 1 ? ignoredKeys : undefined);
  for (let i = 0; i < sortedKeys.length; i++) {
    const key = sortedKeys[i];
    const propVal = record[key];
    if (propVal === undefined || typeof propVal === 'function' || typeof propVal === 'symbol') {
      continue;
    }
    mixHashInt(0x4b);
    mixHashString(key);
    walkHashValue(propVal, ignoredKeys, depth + 1);
  }
  mixHashInt(0x7d);
}

function streamHash(data: unknown, ignoredKeys?: ReadonlySet<string>): string {
  _h1 = 0x811c9dc5 | 0;
  _h2 = 0x811c9dc5 ^ 0x9e3779b9;
  _keyCacheCursor = 0;
  try {
    walkHashValue(data, ignoredKeys, 0);
  } finally {
    _keyCacheRaw[0] = _keyCacheRaw[1] = _keyCacheRaw[2] = _keyCacheRaw[3] = null;
    _keyCacheSorted[0] = _keyCacheSorted[1] = _keyCacheSorted[2] = _keyCacheSorted[3] = null;
    _keyCacheIgnoredKeys[0] = _keyCacheIgnoredKeys[1] = _keyCacheIgnoredKeys[2] = _keyCacheIgnoredKeys[3] = null;
  }

  let h1 = _h1;
  let h2 = _h2;
  h1 ^= h2 >>> 16;
  h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b);
  h1 = Math.imul(h1 ^ (h1 >>> 13), 0xc2b2ae35);
  h1 ^= h1 >>> 16;

  h2 ^= h1 >>> 16;
  h2 = Math.imul(h2 ^ (h2 >>> 16), 0x85ebca6b);
  h2 = Math.imul(h2 ^ (h2 >>> 13), 0xc2b2ae35);
  h2 ^= h2 >>> 16;

  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function quickHash(data: unknown): string {
  return streamHash(data);
}

/**
 * The repository endpoint does not round-trip client-only fields. Keep them
 * out of sync fingerprints while still sending the unchanged store value.
 * Uses the same field set as stripLocalRepositoryFields so the pull and push
 * fingerprints always project the identical shape (Issue #304 loop-breaker).
 */
export function repositoryPayloadHash(repositories: Repository[]): string {
  return streamHash(repositories, CLIENT_ONLY_REPOSITORY_FIELDS);
}

/** Canonical fingerprint for the vector search config.
 *
 * The backend GET payload and the store config have different key sets/order
 * (backend adds authTokenStatus/status/lastSyncAt, the store always carries
 * embeddingFormatVersion). A naive quickHash over each raw side therefore never
 * matches, which kept the poll→push loop running forever. Fingerprinting only the
 * shared, meaningful fields makes both sides converge after one round-trip.
 */
export function vectorSearchFingerprint(config: unknown): string {
  const c = (config ?? {}) as Record<string, unknown>;
  return quickHash({
    enabled: !!c.enabled,
    workerUrl: c.workerUrl ?? '',
    authToken: c.authToken ?? '',
    embeddingConfigId: c.embeddingConfigId ?? '',
    indexMode: c.indexMode ?? 'readme',
    readmeMaxChars: c.readmeMaxChars ?? 6000,
    searchThreshold: c.searchThreshold ?? 0.35,
    searchTopK: c.searchTopK ?? 30,
    enableHyDE: c.enableHyDE ?? true,
    enableReranking: c.enableReranking ?? true,
    embeddingFormatVersion: c.embeddingFormatVersion ?? null,
  });
}

/**
 * Decide whether a fresh/empty backend must NOT overwrite a locally configured
 * vector search. Mirrors the repositories bootstrap guard: on the first-ever sync
 * in this session, an empty backend (nothing stored) must not wipe a working local
 * config — otherwise the local worker/embedding setup is lost and the follow-up
 * push then persists the wiped (empty) config to the backend. When true, the
 * caller keeps the local config and pushes it up instead.
 */
export function shouldPreserveLocalVectorSearch(
  backendConfig: unknown,
  localConfig: unknown,
  isFirstSync: boolean
): boolean {
  if (!isFirstSync) return false;
  const b = (backendConfig ?? {}) as Record<string, unknown>;
  const l = (localConfig ?? {}) as Record<string, unknown>;
  const backendEmpty = !b.enabled && !b.workerUrl && !b.embeddingConfigId;
  const localConfigured = !!(l.enabled || l.workerUrl || l.embeddingConfigId);
  return backendEmpty && localConfigured;
}

/**
 * True when the backend's stored vector-search authToken is unusable (empty or
 * failed to decrypt) but the local client has a working token to preserve. The
 * caller must then queue a repair push: during a pull the store subscription is
 * suppressed, so without it the preserved token would never reach the backend,
 * the stored fingerprint (with the local token) would never match the backend's
 * empty token, and the poll→push loop would run forever.
 */
export function shouldQueueVectorSearchRepairPush(backendConfig: unknown, localConfig: unknown): boolean {
  const b = (backendConfig ?? {}) as Record<string, unknown>;
  const l = (localConfig ?? {}) as Record<string, unknown>;
  const backendTokenUnusable = b.authTokenStatus === 'decrypt_failed' || !b.authToken;
  return backendTokenUnusable && !!l.authToken;
}

function setRepositorySyncVisualState(isSyncing: boolean): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('gsm:repository-sync-visual-state', { detail: { isSyncing } }));
}

/**
 * Mark a deferred collection as needed by the running client and pull it right
 * away, without waiting for the next poll.
 *
 * Releases are pulled here instead of during startup: they are the largest
 * payload, and while the releases view itself is lazy, the repository cards
 * read them for platform badges, so they cannot wait for that view to mount.
 * Loading them after the first paint keeps them off the critical path while
 * their freshness afterwards comes from the regular poll.
 */
export async function loadDeferredReleases(): Promise<void> {
  _demandedCollections.add('releases');
  if (!backend.isAvailable) return;

  // A local edit owns this shard until its push lands; the next poll — releases
  // are demanded by now — applies the remote copy instead.
  if (_hasPendingLocalChanges || _debounceTimer) return;

  const startTime = Date.now();
  try {
    const result = await backend.fetchReleases();
    const hash = quickHash(result.releases);
    if (hash === _lastHash.releases) return;

    const state = useAppStore.getState();
    if (result.releases.length === 0 && state.releases.length > 0) {
      // Same guard as the regular pull: an empty backend copy must not wipe
      // local releases, so queue the local list for pushing instead.
      _hasPendingPush = true;
      void syncToBackend();
      return;
    }

    _isSyncingFromBackend = true;
    try {
      state.setReleases(result.releases);
      _lastHash.releases = hash;
      logger.info('sync.deferredReleases', 'Loaded releases from backend', {
        count: result.releases.length,
        durationMs: Date.now() - startTime,
      });
    } finally {
      _isSyncingFromBackend = false;
    }
  } catch (err) {
    logger.warn('sync.deferredReleases', 'Failed to load releases from backend', {
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - startTime,
    });
  }
}

/**
 * Pull all data from backend and update local store.
 * Backend-first strategy: backend data overwrites local data.
 * Silent: errors logged to console only.
 */
export async function syncFromBackend(options: { force?: boolean } = {}): Promise<void> {
  if (!backend.isAvailable) return;
  if (!options.force && (
    _isSyncingFromBackendActive ||
    _isPushingToBackend ||
    _hasPendingLocalChanges ||
    _debounceTimer
  )) {
    return;
  }
  if (options.force) {
    if (_debounceTimer) {
      clearTimeout(_debounceTimer);
      _debounceTimer = null;
    }
    _hasPendingLocalChanges = false;
    _hasPendingPush = false;
    // Wait for any in-flight pull to finish before starting a forced one,
    // so the old pull's results are fully committed and we don't race.
    await waitForInFlightSync();
    // Reset fingerprints so every shard is applied regardless of prior hash.
    resetSyncHashes();
  }
  if (_isSyncingFromBackendActive) return;

  _isSyncingFromBackendActive = true;

  const doSync = async () => {
  const startTime = Date.now();
  try {
    const repositoriesBeforeFetch = useAppStore.getState().repositories;
    // Releases are only fetched once something needs them (see
    // loadDeferredReleases), so the startup pull stays limited to the small
    // collections plus the repositories of the current view. A forced pull is
    // an explicit "restore everything" and always includes them.
    const pullReleases = Boolean(options.force) || _demandedCollections.has('releases');
    const [reposResult, releasesResult, aiResult, webdavResult, embeddingResult, vectorSearchResult, settingsResult] = await Promise.allSettled([
      backend.fetchRepositories(),
      pullReleases ? backend.fetchReleases() : Promise.resolve(null),
      backend.fetchAIConfigs(),
      backend.fetchWebDAVConfigs(),
      backend.fetchEmbeddingConfigs(),
      backend.fetchVectorSearchConfig(),
      backend.fetchSettings(),
    ]);

    // Local edits made during the fetch must be pushed before applying the
    // stale snapshot. The fetched repositories still matter: the queued full
    // push would otherwise delete remotely arrived repositories missing from
    // its request, so merge those into the store first. A fetched repository
    // counts as arrived only when it was absent before the pull started —
    // otherwise it was deleted locally during the fetch and must stay
    // deleted — and is still absent from the store now.
    if (_hasPendingLocalChanges) {
      if (reposResult.status === 'fulfilled') {
        const repositoriesNow = useAppStore.getState().repositories;
        const knownBeforeFetch = new Set(repositoriesBeforeFetch.map(repo => repo.id));
        const knownNow = new Set(repositoriesNow.map(repo => repo.id));
        const arrivedRemotely = reposResult.value.repositories.filter(repo =>
          !knownBeforeFetch.has(repo.id) && !knownNow.has(repo.id)
        );
        if (arrivedRemotely.length > 0) {
          useAppStore.getState().setRepositories([...repositoriesNow, ...arrivedRemotely]);
        }
        // A completed fetch — an empty list included — proves the store is
        // complete against the server, so its queued push is safe to drain.
        _hasPendingPush = true;
      }
      // A failed repositories fetch leaves the remote state unknown: the pull
      // must not trigger a push of an unverified list, which would delete
      // remotely arrived repositories. Pending local edits still sync through
      // their own change-driven push once the backend is reachable.
      return;
    }

    const changed = {
      repos: false, releases: false, ai: false, webdav: false,
      embedding: false, vectorSearch: false, settings: false,
    };

    // Compute hashes for each slice — only mark changed if hash differs
    const hashes: Record<string, string> = {};
    if (reposResult.status === 'fulfilled') {
      const hash = repositoryPayloadHash(reposResult.value.repositories);
      if (options.force || hash !== _lastHash.repos) {
        hashes.repos = hash;
        changed.repos = true;
      }
    }

    if (releasesResult.status === 'fulfilled' && releasesResult.value) {
      const hash = quickHash(releasesResult.value.releases);
      if (options.force || hash !== _lastHash.releases) {
        hashes.releases = hash;
        changed.releases = true;
      }
    }

    if (aiResult.status === 'fulfilled') {
      const hash = quickHash(aiResult.value);
      if (options.force || hash !== _lastHash.ai) {
        hashes.ai = hash;
        changed.ai = true;
      }
    }

    if (webdavResult.status === 'fulfilled') {
      const hash = quickHash(webdavResult.value);
      if (options.force || hash !== _lastHash.webdav) {
        hashes.webdav = hash;
        changed.webdav = true;
      }
    }

    if (embeddingResult.status === 'fulfilled') {
      const hash = quickHash(embeddingResult.value);
      if (options.force || hash !== _lastHash.embedding) {
        hashes.embedding = hash;
        changed.embedding = true;
      }
    }

    if (vectorSearchResult.status === 'fulfilled') {
      const hash = vectorSearchFingerprint(vectorSearchResult.value);
      if (options.force || hash !== _lastHash.vectorSearch) {
        changed.vectorSearch = true;
      }
    }

    if (settingsResult.status === 'fulfilled') {
      const hash = quickHash(settingsResult.value);
      if (options.force || hash !== _lastHash.settings) {
        hashes.settings = hash;
        changed.settings = true;
      }
    }

    // Only update store if backend data actually changed
    if (!Object.values(changed).some(Boolean)) {
      _isSyncingFromBackendActive = false;
      return;
    }

    _isSyncingFromBackend = true;
    if (changed.repos || changed.releases) {
      setRepositorySyncVisualState(true);
    }
    const state = useAppStore.getState();

    // Update store then commit hash — hash only changes if setter succeeds
    if (changed.repos && reposResult.status === 'fulfilled') {
      const backendRepos = reposResult.value.repositories;
      const localRepos = state.repositories;
      // Empty backend payloads never wipe local analysis during background
      // polling. A forced login restore must apply the backend copy, including
      // an empty list, because the user explicitly asked to restore from it.
      if (!options.force && backendRepos.length === 0 && localRepos.length > 0) {
        _hasPendingPush = true;
      } else {
        const merged = options.force
          ? backendRepos
          : mergeRepositoriesPreservingLocalMetadata(backendRepos, localRepos);
        state.setRepositories(merged, options.force ? { allowEmpty: true } : undefined);
        // The pull is now the basis for the next push's deletion set.
        _knownRemoteRepoIds = new Set(backendRepos.map((repo) => repo.id));
        // Commit the RAW backend hash, not the merged one. The merge preserves
        // local-only metadata (e.g. vector_indexed_at) the backend never stores,
        // so hashing `merged` here made the next poll's backend hash differ
        // forever — re-applying setRepositories every poll cycle.
        _lastHash.repos = hashes.repos;
      }
    }
    if (changed.releases && releasesResult.status === 'fulfilled' && releasesResult.value) {
      const backendReleases = releasesResult.value.releases;
      if (!options.force && backendReleases.length === 0 && state.releases.length > 0) {
        _hasPendingPush = true;
      } else {
        state.setReleases(backendReleases, options.force ? { allowEmpty: true } : undefined);
        _lastHash.releases = hashes.releases;
      }
    }
    if (changed.ai && aiResult.status === 'fulfilled') {
      // Filter out configs with decrypt_failed status — preserve local apiKey values
      // to prevent backend decryption failures from overwriting valid local data.
      const backendConfigs = aiResult.value;
      const localConfigs = state.aiConfigs;
      const mergedConfigs = backendConfigs.map(bc => {
        if (bc.apiKeyStatus === 'decrypt_failed' || !bc.apiKey) {
          const local = localConfigs.find(lc => lc.id === bc.id);
          if (local && local.apiKey) {
            logger.warn('sync.decryptFailed', `Backend decrypt_failed for AI config "${bc.name}", preserving local apiKey`);
            return { ...bc, apiKey: local.apiKey, apiKeyStatus: 'ok' as const };
          }
        }
        return bc;
      });
      state.setAIConfigs(mergedConfigs);
      // Store raw backend hash so change detection compares against the same payload.
      // Using mergedConfigs would cause a mismatch and re-trigger on every poll.
      _lastHash.ai = hashes.ai;
    }
    if (changed.webdav && webdavResult.status === 'fulfilled') {
      // Filter out configs with decrypt_failed status — preserve local password values
      // to prevent backend decryption failures from overwriting valid local data.
      const backendConfigs = webdavResult.value;
      const localConfigs = state.webdavConfigs;
      const mergedConfigs = backendConfigs.map(bc => {
        if (bc.passwordStatus === 'decrypt_failed' || !bc.password) {
          const local = localConfigs.find(lc => lc.id === bc.id);
          if (local && local.password) {
            logger.warn('sync.decryptFailed', `Backend decrypt_failed for WebDAV config "${bc.name}", preserving local password`);
            return { ...bc, password: local.password, passwordStatus: 'ok' as const };
          }
        }
        return bc;
      });
      state.setWebDAVConfigs(mergedConfigs);
      // Store raw backend hash for consistent change detection
      _lastHash.webdav = hashes.webdav;
    }
    if (changed.embedding && embeddingResult.status === 'fulfilled') {
      const backendConfigs = embeddingResult.value;
      const localConfigs = state.embeddingConfigs;
      const mergedConfigs = backendConfigs.map(bc => {
        if (bc.apiKeyStatus === 'decrypt_failed' || !bc.apiKey) {
          const local = localConfigs.find(lc => lc.id === bc.id);
          if (local && local.apiKey) {
            logger.warn('sync.decryptFailed', `Backend decrypt_failed for embedding config "${bc.name}", preserving local apiKey`);
            return { ...bc, apiKey: local.apiKey, apiKeyStatus: 'ok' as const };
          }
        }
        return bc;
      });
      state.setEmbeddingConfigs(mergedConfigs);
      _lastHash.embedding = hashes.embedding;
    }
    if (changed.vectorSearch && vectorSearchResult.status === 'fulfilled') {
      const backendConfig = vectorSearchResult.value;
      const localConfig = state.vectorSearchConfig;
      // Bootstrap guard (mirrors repositories): a fresh/empty backend must not
      // wipe a locally-configured vector search — keep local and push it up.
      if (shouldPreserveLocalVectorSearch(backendConfig, localConfig, _lastHash.vectorSearch === '')) {
        _hasPendingPush = true;
      } else {
        // Preserve local authToken if backend returned empty or decrypt_failed,
        // and queue a repair push so the backend is re-synced with it. Without
        // the push the preserved token stays local-only and the poll loop keeps
        // re-detecting the backend/effective fingerprint mismatch.
        if (shouldQueueVectorSearchRepairPush(backendConfig, localConfig)) {
          logger.warn('sync.decryptFailed', 'Backend decrypt_failed for vector search authToken, preserving local value');
          backendConfig.authToken = localConfig.authToken;
          _hasPendingPush = true;
        }
        state.setVectorSearchConfig(backendConfig);
        // Fingerprint the effective store config (after merge/normalization) so it
        // matches the push fingerprint in syncToBackend(); hashing the raw backend
        // payload instead would leave the two sides forever unequal.
        _lastHash.vectorSearch = vectorSearchFingerprint(useAppStore.getState().vectorSearchConfig);
      }
    }
    // Sync active selections from settings
    if (changed.settings && settingsResult.status === 'fulfilled') {
      const settings = settingsResult.value;
      if (typeof settings.activeAIConfig === 'string' || settings.activeAIConfig === null) {
        state.setActiveAIConfig(settings.activeAIConfig as string | null);
      }
      if (typeof settings.activeWebDAVConfig === 'string' || settings.activeWebDAVConfig === null) {
        state.setActiveWebDAVConfig(settings.activeWebDAVConfig as string | null);
      }
      if (typeof settings.activeEmbeddingConfig === 'string' || settings.activeEmbeddingConfig === null) {
        state.setActiveEmbeddingConfig(settings.activeEmbeddingConfig as string | null);
      }
      if (Array.isArray(settings.hiddenDefaultCategoryIds)) {
        const nextHiddenIds = settings.hiddenDefaultCategoryIds.filter((id): id is string => typeof id === 'string');
        const currentHiddenIds = state.hiddenDefaultCategoryIds || [];
        for (const id of currentHiddenIds) {
          if (!nextHiddenIds.includes(id)) {
            state.showDefaultCategory(id);
          }
        }
        for (const id of nextHiddenIds) {
          if (!currentHiddenIds.includes(id)) {
            state.hideDefaultCategory(id);
          }
        }
      }
      if (Array.isArray(settings.categoryOrder)) {
        useAppStore.setState({ categoryOrder: settings.categoryOrder.filter((id: unknown): id is string => typeof id === 'string') });
      }
      if (Array.isArray(settings.customCategories)) {
        useAppStore.setState({ customCategories: settings.customCategories });
      }
      if (Array.isArray(settings.assetFilters)) {
        useAppStore.setState({ assetFilters: normalizeAssetFilters(settings.assetFilters) });
      }
      if (
        settings.defaultCategoryOverrides !== null
        && typeof settings.defaultCategoryOverrides === 'object'
        && !Array.isArray(settings.defaultCategoryOverrides)
      ) {
        useAppStore.setState({
          defaultCategoryOverrides: settings.defaultCategoryOverrides as typeof state.defaultCategoryOverrides,
        });
      }
      if (settings.releaseSourceSettings && typeof settings.releaseSourceSettings === 'object') {
        state.setReleaseSourceSettings(settings.releaseSourceSettings as typeof state.releaseSourceSettings);
      }
      if (typeof settings.collapsedSidebarCategoryCount === 'number' && settings.collapsedSidebarCategoryCount >= 1) {
        useAppStore.setState({ collapsedSidebarCategoryCount: settings.collapsedSidebarCategoryCount });
      }
      _lastHash.settings = hashes.settings;
    }

    logger.info('sync.pullFromBackend', 'Synced from backend (data changed)', { ...changed, durationMs: Date.now() - startTime });
  } catch (err) {
    logger.errorFromError('sync.pullFromBackend', 'Failed to sync from backend', err, { durationMs: Date.now() - startTime });
  } finally {
    setRepositorySyncVisualState(false);
    _isSyncingFromBackend = false;
    _isSyncingFromBackendActive = false;
    // Drain pending push that was queued during pull
    if (_hasPendingPush) {
      _hasPendingPush = false;
      void syncToBackend();
    }
  }
  }; // end doSync

  const currentPromise = doSync();
  _syncPromise = currentPromise;
  try {
    await currentPromise;
  } finally {
    if (_syncPromise === currentPromise) {
      _syncPromise = null;
    }
  }
}

/**
 * Push current local state to backend.
 * Silent: errors are logged and reported as false, not thrown.
 * Queued callers wait for a push containing the latest local state.
 */
export async function syncToBackend(): Promise<boolean> {
  if (!backend.isAvailable) return true;
  if (_isSyncingFromBackendActive) {
    _hasPendingPush = true;
    await waitForInFlightSync();
    return syncToBackend();
  }
  if (_pushPromise) {
    _hasPendingPush = true;
    return _pushPromise;
  }

  const pushLatest = async (): Promise<boolean> => {
    let succeeded = await pushToBackend();
    // Requests and edits arriving after the snapshot need a fresh push.
    // Failed writes stay pending for retry without an automatic retry loop.
    while (_hasPendingPush || (succeeded && _hasPendingLocalChanges)) {
      succeeded = await pushToBackend();
    }
    return succeeded;
  };
  const currentPromise = pushLatest();
  _pushPromise = currentPromise;
  try {
    return await currentPromise;
  } finally {
    if (_pushPromise === currentPromise) _pushPromise = null;
  }
}

/**
 * Push one snapshot of the current store slices to the backend.
 * Reports per-slice write failures through the returned flag instead of
 * throwing; local edits made while the snapshot is in flight stay pending
 * for the next push.
 */
async function pushToBackend(): Promise<boolean> {
  _isPushingToBackend = true;
  _hasPendingPush = false;
  _hasPendingLocalChanges = false;
  setRepositorySyncVisualState(true);
  const pushStartTime = Date.now();
  try {
    const state = useAppStore.getState();

    const currentRepoIds = new Set(state.repositories.map((repo) => repo.id));
    const removedRepoIds = [..._knownRemoteRepoIds].filter((id) => !currentRepoIds.has(id));

    const results = await Promise.allSettled([
      backend.syncRepositories(state.repositories, removedRepoIds),
      backend.syncReleases(state.releases),
      backend.syncAIConfigs(state.aiConfigs),
      backend.syncWebDAVConfigs(state.webdavConfigs),
      backend.syncEmbeddingConfigs(state.embeddingConfigs),
      backend.syncVectorSearchConfig(state.vectorSearchConfig),
      backend.syncSettings({
        activeAIConfig: state.activeAIConfig,
        activeWebDAVConfig: state.activeWebDAVConfig,
        activeEmbeddingConfig: state.activeEmbeddingConfig,
        hiddenDefaultCategoryIds: state.hiddenDefaultCategoryIds,
        categoryOrder: state.categoryOrder,
        customCategories: state.customCategories,
        assetFilters: state.assetFilters,
        defaultCategoryOverrides: state.defaultCategoryOverrides,
        releaseSourceSettings: state.releaseSourceSettings,
        collapsedSidebarCategoryCount: state.collapsedSidebarCategoryCount,
      }),
    ]);
    const [reposSync, releasesSync, aiSync, webdavSync, embeddingSync, vectorSearchSync, settingsSync] = results;

    const failures = results.filter(r => r.status === 'rejected');
    if (failures.length > 0) {
      logger.warn('sync.pushToBackend', `Synced to backend with ${failures.length} error(s)`, { failureCount: failures.length, durationMs: Date.now() - pushStartTime });
      _hasPendingLocalChanges = true;
      // Silent failures used to let users keep editing while nothing reached D1.
      reportSyncFailure(failures.map((failure) => (failure as PromiseRejectedResult).reason));
    } else {
      logger.info('sync.pushToBackend', 'Synced to backend', { durationMs: Date.now() - pushStartTime });
      useAppStore.getState().setSyncError(null);
    }

    // Only update _lastHash for successfully synced slices.
    // Hash the raw pushed payload (local-only fields like vector_indexed_at are
    // never stored by the backend), so the next pull compares against the same
    // projection and doesn't re-apply setRepositories after a push.
    if (reposSync.status === 'fulfilled') {
      _lastHash.repos = repositoryPayloadHash(state.repositories);
      _knownRemoteRepoIds = currentRepoIds;
    }
    if (releasesSync.status === 'fulfilled') _lastHash.releases = quickHash(state.releases);
    if (aiSync.status === 'fulfilled') _lastHash.ai = quickHash(state.aiConfigs);
    if (webdavSync.status === 'fulfilled') _lastHash.webdav = quickHash(state.webdavConfigs);
    if (embeddingSync.status === 'fulfilled') _lastHash.embedding = quickHash(state.embeddingConfigs);
    if (vectorSearchSync.status === 'fulfilled') _lastHash.vectorSearch = vectorSearchFingerprint(state.vectorSearchConfig);
    if (settingsSync.status === 'fulfilled') {
      _lastHash.settings = quickHash({
        activeAIConfig: state.activeAIConfig,
        activeWebDAVConfig: state.activeWebDAVConfig,
        activeEmbeddingConfig: state.activeEmbeddingConfig,
        hiddenDefaultCategoryIds: state.hiddenDefaultCategoryIds,
        categoryOrder: state.categoryOrder,
        customCategories: state.customCategories,
        assetFilters: state.assetFilters,
        defaultCategoryOverrides: state.defaultCategoryOverrides,
        releaseSourceSettings: state.releaseSourceSettings,
        collapsedSidebarCategoryCount: state.collapsedSidebarCategoryCount,
      });
    }
    return failures.length === 0;
  } catch (err) {
    logger.errorFromError('sync.pushToBackend', 'Failed to sync to backend', err, { durationMs: Date.now() - pushStartTime });
    _hasPendingLocalChanges = true;
    return false;
  } finally {
    setRepositorySyncVisualState(false);
    _isPushingToBackend = false;
  }
}

/**
 * Immediately push current local state to backend.
 * Used for destructive/high-priority operations such as unstar/delete.
 * Silent by default: failures are logged and left pending for the next push,
 * the contract every pre-existing caller was written against. Pass
 * `reportFailures` to reject instead, so a caller can surface an explicit
 * synchronization warning (e.g. the batch star import dialog).
 */
export async function forceSyncToBackend(options: { reportFailures?: boolean } = {}): Promise<void> {
  clearPushTimers();
  _hasPendingLocalChanges = true;
  if (!await syncToBackend() && options.reportFailures) {
    throw new Error('Failed to sync to backend');
  }
}

/**
 * Subscribe to Zustand store changes and auto-push to backend with 2s debounce.
 * Returns an unsubscribe function for cleanup.
 */
export function startAutoSync(): () => void {
  // Guard: if already running, stop previous instance first
  if (_storeUnsubscribe) {
    _storeUnsubscribe();
    _storeUnsubscribe = null;
  }
  if (_pollTimer) {
    clearInterval(_pollTimer);
    _pollTimer = null;
  }
  clearPushTimers();
  // Reset in-flight state flags to prevent permanent sync blocking,
  // but preserve pull activity if an actual pull Promise is currently executing.
  if (!_syncPromise) {
    _isSyncingFromBackend = false;
    _isSyncingFromBackendActive = false;
  }
  _isPushingToBackend = false;
  _hasPendingPush = false;
  _hasPendingLocalChanges = false;
  // 1. Subscribe to local changes → push to backend (2s debounce)
  const unsubscribe = useAppStore.subscribe((state, prevState) => {
    if (_isSyncingFromBackend) return;

    const changed =
      state.repositories !== prevState.repositories ||
      state.releases !== prevState.releases ||
      state.aiConfigs !== prevState.aiConfigs ||
      state.webdavConfigs !== prevState.webdavConfigs ||
      state.embeddingConfigs !== prevState.embeddingConfigs ||
      state.vectorSearchConfig !== prevState.vectorSearchConfig ||
      state.activeAIConfig !== prevState.activeAIConfig ||
      state.activeWebDAVConfig !== prevState.activeWebDAVConfig ||
      state.activeEmbeddingConfig !== prevState.activeEmbeddingConfig ||
      state.hiddenDefaultCategoryIds !== prevState.hiddenDefaultCategoryIds ||
      state.categoryOrder !== prevState.categoryOrder ||
      state.customCategories !== prevState.customCategories ||
      state.assetFilters !== prevState.assetFilters ||
      state.defaultCategoryOverrides !== prevState.defaultCategoryOverrides ||
      state.releaseSourceSettings !== prevState.releaseSourceSettings ||
      state.collapsedSidebarCategoryCount !== prevState.collapsedSidebarCategoryCount;

    if (!changed) return;

    _hasPendingLocalChanges = true;
    _pendingChangeCount += 1;
    if (_pendingChangeCount >= PUSH_MAX_PENDING_CHANGES) {
      triggerDebouncedPush();
      return;
    }

    // Debounce: wait 2s after last change before pushing
    if (_debounceTimer) {
      clearTimeout(_debounceTimer);
    }
    _debounceTimer = setTimeout(() => {
      triggerDebouncedPush();
    }, PUSH_DEBOUNCE_MS);

    // Max-wait ceiling: ensure continuous updates faster than 2s still flush periodically
    if (!_maxWaitTimer) {
      _maxWaitTimer = setTimeout(() => {
        triggerDebouncedPush();
      }, PUSH_MAX_WAIT_MS);
    }
  });
  _storeUnsubscribe = unsubscribe;

  if (_visibilityListener && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', _visibilityListener);
    window.removeEventListener('focus', _visibilityListener);
    _visibilityListener = null;
  }
  if (typeof document !== 'undefined') {
    _visibilityListener = onVisibilityOrFocus;
    document.addEventListener('visibilitychange', _visibilityListener);
    window.addEventListener('focus', _visibilityListener);
  }

  // 2. Poll backend every 30s when visible → pull fresh data for cross-device sync
  _pollTimer = setInterval(() => {
    if (typeof document !== 'undefined' && Boolean(document.hidden)) return;
    _lastSyncAttemptTime = Date.now();
    void syncFromBackend();
  }, POLL_INTERVAL);

  logger.info('sync.start', 'Auto-sync started (push debounce: 2s, poll: 30s, pause-on-hidden)');
  return unsubscribe;
}

/**
 * Stop auto-sync: clear debounce timer and unsubscribe from store.
 */
export function stopAutoSync(unsubscribe: () => void): void {
  clearPushTimers();
  if (_pollTimer) {
    clearInterval(_pollTimer);
    _pollTimer = null;
  }
  if (_visibilityListener && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', _visibilityListener);
    window.removeEventListener('focus', _visibilityListener);
    _visibilityListener = null;
  }
  if (_storeUnsubscribe) {
    _storeUnsubscribe();
    _storeUnsubscribe = null;
  } else {
    unsubscribe();
  }
  // Reset in-flight state flags, preserving active pull if running
  _isPushingToBackend = false;
  if (!_syncPromise) {
    _isSyncingFromBackendActive = false;
    _isSyncingFromBackend = false;
  }
  _hasPendingPush = false;
  _hasPendingLocalChanges = false;
  _lastSyncAttemptTime = -MIN_SYNC_ON_VISIBLE_INTERVAL;
  logger.info('sync.stop', 'Auto-sync stopped');
}
