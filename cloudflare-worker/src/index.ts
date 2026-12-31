import {
  cacheRepositoryReadme,
  cleanupVectorIndex,
  deleteVectorIndex,
  queryVectorIndex,
  refreshSearchProjection,
  searchRepositoryIndex,
  upsertVectorIndex,
  vectorStatus,
} from './search';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, If-None-Match',
  'Access-Control-Expose-Headers': 'ETag',
};

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: CORS_HEADERS });
const apiError = (code: string, error: string, status: number, includeSuccess = false) =>
  json(includeSuccess ? { success: false, error, code } : { error, code }, status);
const NO_STORE_HEADERS: Record<string, string> = {
  ...CORS_HEADERS,
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Vary: 'Authorization',
};
const noStoreJson = (data: unknown, status = 200) => Response.json(data, { status, headers: NO_STORE_HEADERS });

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_AI_REDIRECT_HOPS = 5;
const CREDENTIAL_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
]);

async function fetchAIWithRedirectGuard(
  initialUrl: string,
  headers: Record<string, string>,
  body: string,
): Promise<Response> {
  let currentUrl = initialUrl;
  let currentMethod = 'POST';
  let currentBody: string | undefined = body;
  let currentHeaders = { ...headers };

  for (let hop = 0; hop <= MAX_AI_REDIRECT_HOPS; hop++) {
    const response = await fetch(currentUrl, {
      method: currentMethod,
      headers: currentHeaders,
      body: currentBody,
      redirect: 'manual',
    });
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get('Location');
    if (!location || hop === MAX_AI_REDIRECT_HOPS) return response;

    const nextUrl = new URL(location, currentUrl).toString();
    if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
      currentHeaders = Object.fromEntries(
        Object.entries(currentHeaders).filter(([key]) => !CREDENTIAL_HEADERS.has(key.toLowerCase())),
      );
    }
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
      currentMethod = 'GET';
      currentBody = undefined;
      delete currentHeaders['Content-Type'];
      delete currentHeaders['content-type'];
    }
    currentUrl = nextUrl;
  }

  return json({ error: 'Too many redirects', code: 'TOO_MANY_REDIRECTS' }, 502);
}

const AVATAR_HOSTS = new Set(['avatars.githubusercontent.com', 'camo.githubusercontent.com']);
const MAX_AVATAR_BYTES = 5_000_000;

/**
 * Fields of a repository row that this app reads: the `Repository` contract in
 * src/types plus the fields the search projection indexes. GitHub's starred
 * payload carries roughly 60 more per repo — every `*_url` template,
 * `node_id`, `homepage`, `size`, `watchers_count`, `has_*`, `visibility` —
 * that nothing here reads, so GET responses drop them.
 */
const REPOSITORY_FIELDS = [
  'id', 'name', 'full_name', 'description', 'html_url', 'stargazers_count',
  'forks_count', 'forks', 'language', 'created_at', 'updated_at', 'pushed_at',
  'starred_at', 'owner', 'topics', 'archived', 'disabled', 'fork',
  'is_template', 'open_issues_count', 'default_branch', 'ai_summary',
  'ai_tags', 'ai_platforms', 'analyzed_at', 'analysis_failed',
  'analysis_error', 'subscribed_to_releases', 'custom_description',
  'custom_tags', 'custom_category', 'category_locked', 'description_display',
  'tags_display', 'last_edited', 'vector_indexed_at', 'vector_indexed_license',
  'last_release_fetch_time', 'has_fetched_releases', 'license',
] as const;
const REPOSITORY_FIELD_SET: ReadonlySet<string> = new Set(REPOSITORY_FIELDS);
const REPOSITORY_OWNER_FIELDS = ['login', 'avatar_url'] as const;
const REPOSITORY_OWNER_FIELD_SET: ReadonlySet<string> = new Set(REPOSITORY_OWNER_FIELDS);
const REPOSITORY_WRITE_BATCH = 40;
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function pickFields(source: Record<string, unknown>, fields: ReadonlySet<string>): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(source)) {
    if (fields.has(field)) picked[field] = value;
  }
  return picked;
}

/**
 * Drop every repository field the app never reads; absent fields stay absent.
 */
function projectRepository(row: unknown): unknown {
  const source = asRecord(row);
  if (!source) return row;
  const projected = pickFields(source, REPOSITORY_FIELD_SET);
  const owner = asRecord(source.owner);
  if (owner) projected.owner = pickFields(owner, REPOSITORY_OWNER_FIELD_SET);
  return projected;
}

/**
 * One row per repository keeps every write well under the 2 MB per-row limit
 * (the whole library used to live in a single `sync_state` value) and keeps the
 * payload proportional to what actually changed.
 */
function repositoryRowId(record: Record<string, unknown>): number | null {
  return typeof record.id === 'number' && Number.isSafeInteger(record.id) ? record.id : null;
}

async function readRepositoryRows(env: Env): Promise<Array<{ id: number; payload: Record<string, unknown> }>> {
  const result = await env.DB.prepare('SELECT id, payload FROM repositories ORDER BY id')
    .all<{ id: number; payload: string }>();
  const rows: Array<{ id: number; payload: Record<string, unknown> }> = [];
  for (const row of result.results ?? []) {
    try {
      const record = asRecord(JSON.parse(row.payload));
      if (record) rows.push({ id: row.id, payload: record });
    } catch {
      // A corrupt row must not take down the whole list.
    }
  }
  return rows;
}

async function storedRepositoryIds(env: Env): Promise<number[]> {
  const result = await env.DB.prepare('SELECT id FROM repositories').all<{ id: number }>();
  return (result.results ?? []).map((row) => Number(row.id));
}

async function writeRepositoryRows(env: Env, repositories: Array<Record<string, unknown>>): Promise<void> {
  const now = Date.now();
  for (let index = 0; index < repositories.length; index += REPOSITORY_WRITE_BATCH) {
    const batch = repositories.slice(index, index + REPOSITORY_WRITE_BATCH).map((repository) =>
      env.DB.prepare(
        'INSERT INTO repositories (id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
      ).bind(repositoryRowId(repository), JSON.stringify(repository), now),
    );
    await env.DB.batch(batch);
  }
}

async function deleteRepositoryRows(env: Env, ids: number[]): Promise<void> {
  for (let index = 0; index < ids.length; index += REPOSITORY_WRITE_BATCH) {
    const batch = ids.slice(index, index + REPOSITORY_WRITE_BATCH).map((id) =>
      env.DB.prepare('DELETE FROM repositories WHERE id = ?').bind(id),
    );
    await env.DB.batch(batch);
  }
}

function parseRpcPort(value: unknown): number | null {
  const port = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function rpcValidationError(code: string, error: string, includeSuccess: boolean): Response {
  return apiError(code, error, 400, includeSuccess);
}

async function readState(env: Env, key: string, fallback: unknown): Promise<unknown> {
  const row = await env.DB.prepare('SELECT value FROM sync_state WHERE key = ?').bind(key).first<{ value: string }>();
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

/**
 * Cloudflare turns a strong ETag into a weak one (`W/"..."`) when it compresses the
 * response, and If-None-Match may carry a comma separated list, so compare the opaque
 * digest only.
 */
function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const expected = etag.replace(/^W\//, '').replace(/"/g, '');
  return ifNoneMatch.split(',').some((candidate) => candidate.trim().replace(/^W\//, '').replace(/"/g, '') === expected);
}

/** Strong ETag for a JSON body so conditional GETs can answer 304. */
async function strongEtag(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `"${hex}"`;
}

async function writeState(env: Env, key: string, value: unknown): Promise<void> {
  await env.DB.prepare('INSERT INTO sync_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(key, JSON.stringify(value), Date.now()).run();
}

/** Credentials and settings owned by removed runtimes must never enter Worker D1. */
function withoutDeprecatedSettings(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const removedKeys = new Set([
    'github_token',
    'github_token_status',
    'backendApiSecret',
    'backend_api_secret',
    'backendUrl',
    'backend_url',
    'mcpConfig',
    'mcp_config',
    'proxyConfig',
    'proxy_config',
  ]);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !removedKeys.has(key)),
  );
}

async function readSettings(env: Env): Promise<Record<string, unknown>> {
  // Read-only: sanitizing on read used to write to D1, which made a failed
  // write break a plain GET and let concurrent reads race on the same row.
  return withoutDeprecatedSettings(await readState(env, 'settings', {}));
}

type AIConfig = {
  id?: unknown;
  apiType?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
  reasoningEffort?: unknown;
  [key: string]: unknown;
};

function buildApiUrl(baseUrl: string, pathWithVersion: string): string {
  const baseUrlWithSlash = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const versionPrefix = pathWithVersion.split('/')[0] || '';

  try {
    const base = new URL(baseUrlWithSlash);
    const basePath = base.pathname.replace(/\/$/, '');
    const hasVersionInBase = /\/v\d+(?:beta|alpha)?$/.test(basePath);

    if (hasVersionInBase) {
      const endpointPath = pathWithVersion.includes('/') ? pathWithVersion.split('/').slice(1).join('/') : pathWithVersion;
      return new URL(endpointPath, baseUrlWithSlash).toString();
    }
    if (versionPrefix && new RegExp(`/${versionPrefix}$`).test(basePath) && pathWithVersion.startsWith(`${versionPrefix}/`)) {
      return new URL(pathWithVersion.slice(versionPrefix.length + 1), baseUrlWithSlash).toString();
    }
    return new URL(pathWithVersion, baseUrlWithSlash).toString();
  } catch {
    return `${baseUrlWithSlash}${pathWithVersion}`;
  }
}

function normalizeReasoningEffort(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value === 'minimal' ? 'low' : value;
}

async function getAIConfigs(env: Env): Promise<AIConfig[]> {
  const configs = await readState(env, 'configs/ai', []);
  return Array.isArray(configs) ? configs as AIConfig[] : [];
}

async function saveAIConfigs(env: Env, configs: AIConfig[]): Promise<void> {
  await writeState(env, 'configs/ai', configs);
}

/** Constant-time-ish comparison so a wrong secret cannot be timed out byte by byte. */
function secretEquals(candidate: string, expected: string): boolean {
  const left = new TextEncoder().encode(candidate);
  const right = new TextEncoder().encode(expected);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index++) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}

function requestSecret(request: Request): string {
  const header = request.headers.get('Authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  return (request.headers.get('X-Api-Secret') || '').trim();
}

const DEFAULT_API_SECRET = 'syquui123';

/**
 * Shared-secret gate for every /api route.
 *
 * Defaults to DEFAULT_API_SECRET so personal Worker deployments stay gated
 * even before `API_SECRET` is explicitly configured via `wrangler secret put`.
 */
function authorizeApiRequest(request: Request, env: Env, url: URL): Response | null {
  const expected = (env.API_SECRET || '').trim() || DEFAULT_API_SECRET;
  if (!secretEquals(requestSecret(request), expected)) {
    return json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
  }
  const allowedOrigin = (env.ALLOWED_ORIGIN || '').trim();
  const origin = request.headers.get('Origin') || '';
  if (allowedOrigin && origin && origin !== allowedOrigin && origin !== url.origin) {
    return json({ error: 'Origin not allowed', code: 'ORIGIN_NOT_ALLOWED' }, 403);
  }
  return null;
}

async function handleApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/health') return json({ status: 'ok', mode: 'worker-env', service: 'github-stars-manager' });
  if (url.pathname === '/api/avatar' && request.method === 'GET') {
    let target: URL;
    try {
      target = new URL(url.searchParams.get('u') || '');
    } catch {
      return json({ error: 'u must be an absolute https URL on an allowed host' }, 400);
    }
    // Avatars only: `github.com` used to be accepted wholesale, which turned the
    // route into an open proxy for archives and release binaries. Keep the two
    // avatar shapes the app generates: `/u/<id>` uploads and `/<login>.png`.
    const githubAvatarPath = target.hostname === 'github.com'
      && /^\/(?:u\/\d+|[A-Za-z0-9][A-Za-z0-9-]*\.png)(?:\/|$)/.test(target.pathname);
    if (target.protocol !== 'https:' || !(AVATAR_HOSTS.has(target.hostname) || githubAvatarPath)) {
      return json({ error: 'u must be an absolute https URL on an allowed host' }, 400);
    }
    const declaredLength = Number(target.searchParams.get('size') || 0);
    if (declaredLength > MAX_AVATAR_BYTES) return new Response(null, { status: 413, headers: CORS_HEADERS });
    const targetUrl = target.toString();
    const upstream = await fetch(targetUrl, { cf: { cacheEverything: true, cacheTtl: 86400, cacheKey: targetUrl } });
    const contentType = upstream.headers.get('Content-Type') || '';
    const contentLength = Number(upstream.headers.get('Content-Length') || 0);
    if (!upstream.ok || !contentType.startsWith('image/') || contentLength > MAX_AVATAR_BYTES) {
      return new Response(null, {
        status: upstream.ok ? 502 : upstream.status,
        headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' },
      });
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  }

  // Everything else needs the shared Worker secret. `/api/health` and
  // `/api/avatar` stay public: one is a probe, the other only proxies public
  // GitHub images from an <img> tag that cannot send headers.
  const unauthorized = authorizeApiRequest(request, env, url);
  if (unauthorized) return unauthorized;
  if (url.pathname === '/api/session' && request.method === 'GET') {
    if (!env.GITHUB_TOKEN) return apiError('GITHUB_TOKEN_NOT_CONFIGURED', 'GITHUB_TOKEN is not configured', 503);
    const response = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'github-stars-manager-worker' },
    });
    return new Response(response.body, { status: response.status, headers: CORS_HEADERS });
  }
  if (url.pathname.startsWith('/api/proxy/github/') && request.method === 'POST') {
    if (!env.GITHUB_TOKEN) return apiError('GITHUB_TOKEN_NOT_CONFIGURED', 'GITHUB_TOKEN is not configured', 503);
    const endpoint = url.pathname.replace('/api/proxy/github', '') + url.search;
    const payload = await request.json() as { method?: string; headers?: Record<string, string>; body?: unknown };
    const requestBody = payload.body == null
      ? undefined
      : typeof payload.body === 'string'
        ? payload.body
        : JSON.stringify(payload.body);
    // Only forward headers that shape the upstream request. Passing the client
    // map through verbatim let a caller replace the Authorization header.
    const forwarded: Record<string, string> = {};
    for (const name of ['Accept', 'Content-Type', 'X-GitHub-Api-Version', 'If-None-Match']) {
      const value = payload.headers?.[name] ?? payload.headers?.[name.toLowerCase()];
      if (typeof value === 'string' && value) forwarded[name] = value;
    }
    const response = await fetch(`https://api.github.com${endpoint}`, {
      method: payload.method || 'GET',
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'github-stars-manager-worker', ...forwarded, Authorization: `Bearer ${env.GITHUB_TOKEN}` },
      body: requestBody,
    });
    return new Response(response.body, { status: response.status, headers: { ...CORS_HEADERS, 'Content-Type': response.headers.get('Content-Type') || 'application/json' } });
  }
  if (url.pathname === '/api/proxy/ai' && request.method === 'POST') {
    const payload = await request.json() as { configId?: unknown; config?: AIConfig; body?: Record<string, unknown> };
    const configId = typeof payload.configId === 'string' ? payload.configId : '';
    const configs = configId ? await getAIConfigs(env) : [];
    const storedConfig = configId ? configs.find((config) => config.id === configId) : undefined;

    if (configId && !storedConfig) return json({ error: 'AI config not found', code: 'AI_CONFIG_NOT_FOUND' }, 404);
    const config = storedConfig || payload.config;
    if (!config) return json({ error: 'configId or config required', code: 'CONFIG_ID_REQUIRED' }, 400);

    const apiKey = typeof config.apiKey === 'string' ? config.apiKey : '';
    const baseUrl = typeof config.baseUrl === 'string' ? config.baseUrl : '';
    const model = typeof config.model === 'string' ? config.model : '';
    const apiType = typeof config.apiType === 'string' ? config.apiType : 'openai';
    if (!baseUrl || !apiKey || !model) return json({ error: 'baseUrl, apiKey, and model are required', code: 'INVALID_REQUEST' }, 400);

    let endpoint: string;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (apiType === 'claude') {
      endpoint = buildApiUrl(baseUrl, 'v1/messages');
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else if (apiType === 'gemini') {
      const modelName = model.trim().replace(/^models\//, '');
      endpoint = buildApiUrl(baseUrl, `v1beta/models/${encodeURIComponent(modelName)}:generateContent`);
      headers['x-goog-api-key'] = apiKey;
    } else {
      endpoint = apiType === 'openai-compatible'
        ? baseUrl.replace(/\/+$/, '')
        : buildApiUrl(baseUrl, apiType === 'openai-responses' ? 'v1/responses' : 'v1/chat/completions');
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const requestBody = { ...(payload.body || {}), model };
    const reasoningEffort = normalizeReasoningEffort(config.reasoningEffort);
    const supportsReasoning = ['openai', 'openai-responses', 'openai-compatible', 'deepseek', 'mimo'].includes(apiType);
    const effectiveBody = reasoningEffort && model.trim() !== 'deepseek-reasoner' && supportsReasoning && !('reasoning' in requestBody)
      ? { ...requestBody, reasoning: { effort: reasoningEffort } }
      : requestBody;
    const response = await fetchAIWithRedirectGuard(endpoint, headers, JSON.stringify(effectiveBody));
    return new Response(response.body, { status: response.status, headers: { ...CORS_HEADERS, 'Content-Type': response.headers.get('Content-Type') || 'application/json' } });
  }
  const path = url.pathname.replace(/^\/api\//, '');
  if (path === 'search/repositories' && request.method === 'POST') {
    try {
      return json(await searchRepositoryIndex(env, await request.json()));
    } catch (error) {
      console.error(JSON.stringify({ message: 'Repository search failed', error: error instanceof Error ? error.message : String(error) }));
      return json({ error: 'Search index unavailable', code: 'SEARCH_INDEX_UNAVAILABLE' }, 503);
    }
  }
  if (path === 'search/readme' && request.method === 'PUT') {
    try {
      return json({ success: true, ...(await cacheRepositoryReadme(env, await request.json())) });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error), code: 'README_CACHE_FAILED' }, 400);
    }
  }
  if (path === 'search/vector/status' && request.method === 'GET') {
    try {
      return json(await vectorStatus(env));
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error), code: 'VECTORIZE_UNAVAILABLE' }, 503);
    }
  }
  if (path === 'search/vector/query' && request.method === 'POST') {
    try {
      return json(await queryVectorIndex(env, await request.json()));
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error), code: 'VECTOR_QUERY_FAILED' }, 503);
    }
  }
  if (path === 'search/vector/upsert' && request.method === 'POST') {
    try {
      return json({ success: true, ...(await upsertVectorIndex(env, await request.json())) });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error), code: 'VECTOR_UPSERT_FAILED' }, 503);
    }
  }
  if (path === 'search/vector/delete' && request.method === 'POST') {
    try {
      return json({ success: true, ...(await deleteVectorIndex(env, await request.json())) });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error), code: 'VECTOR_DELETE_FAILED' }, 503);
    }
  }
  if (path === 'search/vector/cleanup' && request.method === 'POST') {
    try {
      return json({ success: true, ...(await cleanupVectorIndex(env, await request.json())) });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error), code: 'VECTOR_CLEANUP_FAILED' }, 503);
    }
  }
  if (path === 'configs/ai' && request.method === 'GET') return noStoreJson(await getAIConfigs(env));
  if (path === 'configs/ai/bulk' && request.method === 'PUT') {
    const body = await request.json() as { configs?: AIConfig[] };
    if (!Array.isArray(body.configs)) return apiError('INVALID_REQUEST', 'configs array required', 400);
    await saveAIConfigs(env, body.configs);
    return json({ synced: body.configs.length, skipped: 0, errors: [] });
  }

  if (path === 'repositories' && request.method === 'GET') {
    const rows = await readRepositoryRows(env);
    const payload = rows.map((row) => projectRepository(row.payload));
    const body = JSON.stringify({ repositories: payload, total: payload.length });
    const etag = await strongEtag(body);
    const headers = { ...CORS_HEADERS, ETag: etag, 'Cache-Control': 'no-store' };
    if (etagMatches(request.headers.get('If-None-Match'), etag)) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(body, {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }
  if (path === 'repositories' && request.method === 'PUT') {
    const body = await request.json() as { repositories?: unknown; removedIds?: unknown; isFullSync?: unknown };
    if (!Array.isArray(body.repositories)) return apiError('REPOSITORIES_ARRAY_REQUIRED', 'repositories array required', 400);
    const records = body.repositories
      .map(asRecord)
      .filter((record): record is Record<string, unknown> => record !== null && repositoryRowId(record) !== null);

    const removed = new Set<number>();
    if (Array.isArray(body.removedIds)) {
      for (const candidate of body.removedIds) {
        if (typeof candidate === 'number' && Number.isSafeInteger(candidate)) removed.add(candidate);
      }
    }
    // A full sync replaces the stored set: anything the client no longer holds
    // is deleted, so an unstar from one device still reaches D1.
    if (body.isFullSync === true) {
      const kept = new Set(records.map((record) => repositoryRowId(record) as number));
      for (const id of await storedRepositoryIds(env)) {
        if (!kept.has(id)) removed.add(id);
      }
    }

    const removedIds = [...removed];
    await deleteRepositoryRows(env, removedIds);
    await writeRepositoryRows(env, records);
    ctx.waitUntil(refreshSearchProjection(env, records, removedIds).catch((error) => {
      console.error(JSON.stringify({ message: 'Search projection refresh failed', error: error instanceof Error ? error.message : String(error) }));
    }));
    return json({ success: true, synced: records.length, removed: removedIds.length });
  }
  const collection = path.match(/^(releases|configs\/(?:webdav|embedding))(?:\/bulk)?$/)?.[1];
  if (collection && request.method === 'GET') {
    const value = await readState(env, collection, []);
    if (collection !== 'releases') return noStoreJson(value);
    // Releases are one of the largest payloads; answer conditional GETs with
    // 304 so an unchanged client revalidates without re-downloading them.
    const payload = value;
    const body = JSON.stringify({ [collection]: payload, total: Array.isArray(payload) ? payload.length : 0 });
    const etag = await strongEtag(body);
    const headers = { ...CORS_HEADERS, ETag: etag, 'Cache-Control': 'no-store' };
    if (etagMatches(request.headers.get('If-None-Match'), etag)) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(body, {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }
  if (collection && request.method === 'PUT') {
    const body = await request.json() as Record<string, unknown>;
    const incoming = body[collection] ?? body.configs ?? [];
    await writeState(env, collection, incoming);
    return json({ success: true });
  }
  if (path === 'configs/vector-search' && request.method === 'GET') return json(await readState(env, path, {}));
  if (path === 'configs/vector-search' && request.method === 'PUT') { await writeState(env, path, await request.json()); return json({ success: true }); }
  if (path === 'discovery-analyses' && request.method === 'GET') return json(await readState(env, path, {}));
  if (path === 'discovery-analyses' && request.method === 'PUT') {
    const body = await request.json() as { analyses?: Record<string, unknown> };
    if (!body.analyses || typeof body.analyses !== 'object' || Array.isArray(body.analyses)) {
      return apiError('INVALID_REQUEST', 'analyses object required', 400);
    }
    await writeState(env, path, body.analyses);
    return json({ success: true, count: Object.keys(body.analyses).length });
  }
  if (path === 'settings/rpc-download' && request.method === 'GET') {
    const config = await readState(env, path, {}) as Record<string, unknown>;
    return json({
      enabled: config.enabled === true,
      host: typeof config.host === 'string' ? config.host : '',
      port: typeof config.port === 'number' ? config.port : 6800,
      hasSecret: typeof config.secret === 'string' && config.secret.length > 0,
    });
  }
  if (path === 'settings/rpc-download' && request.method === 'PUT') {
    const body = await request.json() as Record<string, unknown>;
    const host = typeof body.host === 'string' ? body.host.trim() : '';
    const port = parseRpcPort(body.port);
    if (body.enabled === true && !host) return rpcValidationError('RPC_HOST_REQUIRED', 'valid RPC host and port required', false);
    if (port === null) return rpcValidationError('RPC_PORT_INVALID', 'valid RPC host and port required', false);
    const previous = await readState(env, path, {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { enabled: body.enabled === true, host, port };
    if (typeof body.secret === 'string' && body.secret.length > 0) next.secret = body.secret;
    else if (typeof previous.secret === 'string' && previous.secret.length > 0) next.secret = previous.secret;
    await writeState(env, path, next);
    return json({ success: true, hasSecret: typeof next.secret === 'string' && next.secret.length > 0 });
  }
  if (path === 'settings/rpc-download/test' && request.method === 'POST') {
    const body = await request.json() as Record<string, unknown>;
    const host = typeof body.host === 'string' ? body.host.trim() : '';
    const port = parseRpcPort(body.port);
    const secret = typeof body.secret === 'string' ? body.secret : '';
    if (!host) return rpcValidationError('RPC_HOST_REQUIRED', 'valid RPC host and port required', true);
    if (port === null) return rpcValidationError('RPC_PORT_INVALID', 'valid RPC host and port required', true);
    const params = secret ? [`token:${secret}`] : [];
    try {
      const response = await fetch(`http://${host}:${port}/jsonrpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'github-stars-manager', method: 'aria2.getVersion', params }),
      });
      if (!response.ok) return json({ success: false, error: `aria2 returned HTTP ${response.status}` }, 502);
      const result = await response.json() as { error?: { message?: string }; result?: { version?: string } };
      if (result.error) return json({ success: false, error: result.error.message || 'RPC error' }, 502);
      return json({ success: true, version: result.result?.version });
    } catch (error) {
      return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 502);
    }
  }
  if (path === 'download/rpc' && request.method === 'POST') {
    const body = await request.json() as { url?: string; filename?: string };
    const config = await readState(env, 'settings/rpc-download', {}) as Record<string, unknown>;
    const host = typeof config.host === 'string' ? config.host.trim() : '';
    const port = parseRpcPort(config.port);
    const downloadUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (config.enabled !== true) return rpcValidationError('RPC_DOWNLOAD_DISABLED', 'RPC download not configured', true);
    if (!host) return rpcValidationError('RPC_HOST_REQUIRED', 'RPC download not configured', true);
    if (port === null) return rpcValidationError('RPC_PORT_INVALID', 'RPC download not configured', true);
    if (!downloadUrl) return rpcValidationError('RPC_DOWNLOAD_URL_REQUIRED', 'RPC download not configured', true);
    const params: unknown[] = typeof config.secret === 'string' && config.secret ? [`token:${config.secret}`, [downloadUrl]] : [[downloadUrl]];
    if (body.filename) params.push({ out: body.filename });
    try {
      const response = await fetch(`http://${host}:${port}/jsonrpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'github-stars-manager', method: 'aria2.addUri', params }),
      });
      if (!response.ok) return json({ success: false, error: `aria2 returned HTTP ${response.status}` }, 502);
      const result = await response.json() as { error?: { message?: string }; result?: string };
      if (result.error) return json({ success: false, error: result.error.message || 'RPC error' }, 502);
      return json({ success: true, gid: result.result });
    } catch (error) {
      return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 502);
    }
  }
  if (path === 'settings' && request.method === 'GET') return json(await readSettings(env));
  if (path === 'settings' && request.method === 'PUT') {
    await writeState(env, path, withoutDeprecatedSettings(await request.json()));
    return json({ success: true });
  }
  return apiError('NOT_FOUND', 'Not Found', 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env, ctx);
      // Browsers may request the conventional favicon path even though the
      // Vite document points to /icon.png. Redirect it to the shipped asset so
      // a missing optional file cannot enter the asset fallback path.
      if (url.pathname === '/favicon.ico') {
        return Response.redirect(new URL('/icon.png', request.url).toString(), 302);
      }
      if (!env.ASSETS) {
        return new Response('Not Found', {
          status: 404,
          headers: { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      return apiError('INTERNAL_SERVER_ERROR', error instanceof Error ? error.message : String(error), 500, true);
    }
  },
};
