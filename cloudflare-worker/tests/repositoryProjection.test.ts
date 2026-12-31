import { describe, expect, it } from 'vitest';
import worker from '../src/index';

const TEST_SECRET = 'test-secret';
const authHeaders = (extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${TEST_SECRET}`, ...extra });

/**
 * The repositories GET response is projected down to the fields the app reads.
 * Storage keeps one row per repository: a single row for the whole library used
 * to hit D1's 2 MB per-value limit, and a full-array PUT made two open tabs
 * delete each other's stars.
 */
const REPOSITORY_ROW = {
  id: 42,
  node_id: 'R_kgDOTest',
  name: 'demo',
  full_name: 'owner/demo',
  private: false,
  owner: {
    login: 'owner',
    id: 7,
    node_id: 'MDQ6VXNlcjc=',
    avatar_url: 'https://avatars.githubusercontent.com/u/7?v=4',
    gravatar_id: '',
    url: 'https://api.github.com/users/owner',
    html_url: 'https://github.com/owner',
    type: 'User',
    site_admin: false,
  },
  html_url: 'https://github.com/owner/demo',
  description: 'a demo repository',
  fork: false,
  url: 'https://api.github.com/repos/owner/demo',
  forks_url: 'https://api.github.com/repos/owner/demo/forks',
  clone_url: 'https://github.com/owner/demo.git',
  ssh_url: 'git@github.com:owner/demo.git',
  homepage: 'https://example.com',
  size: 1234,
  stargazers_count: 99,
  watchers_count: 99,
  forks_count: 3,
  forks: 3,
  open_issues_count: 5,
  language: 'TypeScript',
  has_issues: true,
  visibility: 'public',
  archived: false,
  disabled: false,
  is_template: false,
  default_branch: 'main',
  topics: ['demo', 'tools'],
  license: 'MIT',
  created_at: '2020-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  pushed_at: '2024-01-02T00:00:00Z',
  starred_at: '2024-02-01T00:00:00Z',
  ai_summary: 'demo summary',
  custom_tags: ['mine'],
};

const SERVED_FIELDS = [
  'ai_summary', 'archived', 'created_at', 'custom_tags', 'default_branch',
  'description', 'disabled', 'fork', 'forks', 'forks_count', 'full_name',
  'html_url', 'id', 'is_template', 'language', 'license', 'name',
  'open_issues_count', 'owner', 'pushed_at', 'stargazers_count', 'starred_at',
  'topics', 'updated_at',
].sort();

type Execution = { results?: unknown[]; first?: unknown };

const createD1Mock = () => {
  const repositories = new Map<number, string>();
  const state = new Map<string, string>();

  const execute = (rawSql: string, args: unknown[]): Execution => {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    if (sql.startsWith('SELECT id, payload FROM repositories')) {
      return {
        results: [...repositories.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([id, payload]) => ({ id, payload })),
      };
    }
    if (sql.startsWith('SELECT id FROM repositories')) {
      return { results: [...repositories.keys()].map((id) => ({ id })) };
    }
    if (sql.startsWith('SELECT COUNT(*) AS count FROM repositories')) {
      return { first: { count: repositories.size } };
    }
    if (sql.startsWith('SELECT COUNT(*) AS count FROM repository_search_documents')) {
      return { first: { count: 0 } };
    }
    if (sql.startsWith('INSERT INTO repositories') || sql.startsWith('INSERT OR REPLACE INTO repositories')) {
      repositories.set(Number(args[0]), String(args[1]));
      return { first: { success: true } };
    }
    if (sql.startsWith('DELETE FROM repositories')) {
      repositories.delete(Number(args[0]));
      return { first: { success: true } };
    }
    if (sql.startsWith('INSERT INTO sync_state') || sql.startsWith('INSERT INTO repository_search')) {
      if (sql.includes('sync_state')) state.set(String(args[0]), String(args[1]));
      return { first: { success: true } };
    }
    if (sql.startsWith('SELECT value FROM sync_state')) {
      const value = state.get(String(args[0]));
      return { first: value === undefined ? null : { value } };
    }
    return {};
  };

  const statement = (sql: string, args: unknown[] = []) => ({
    all: async () => ({ results: execute(sql, args).results ?? [] }),
    first: async () => execute(sql, args).first ?? null,
    run: async () => {
      execute(sql, args);
      return { success: true };
    },
  });

  const db = {
    prepare: (sql: string) => ({
      ...statement(sql),
      bind: (...args: unknown[]) => statement(sql, args),
    }),
    batch: async (statements: Array<{ run: () => Promise<unknown> }>) => {
      for (const item of statements) await item.run();
      return [];
    },
  } as never;

  return { db, repositories };
};

const env = (mock: ReturnType<typeof createD1Mock>, secret: string | null = TEST_SECRET) => ({
  DB: mock.db,
  ...(secret === null ? {} : { API_SECRET: secret }),
} as never);

// The projection refresh runs in the background; settle it instead of leaking
// unhandled rejections from the stub database.
const ctx = { waitUntil: (promise: Promise<unknown>) => { void Promise.resolve(promise).catch(() => {}); } } as never;

const put = (mock: ReturnType<typeof createD1Mock>, body: Record<string, unknown>, headers: Record<string, string> = {}) => worker.fetch(
  new Request('https://gsm.example/api/repositories', {
    method: 'PUT',
    headers: authHeaders({ 'Content-Type': 'application/json', ...headers }),
    body: JSON.stringify(body),
  }),
  env(mock),
  ctx,
);

const get = (mock: ReturnType<typeof createD1Mock>, headers: Record<string, string> = {}) => worker.fetch(
  new Request('https://gsm.example/api/repositories', { headers: authHeaders(headers) }),
  env(mock),
  ctx,
);

const storedIds = (mock: ReturnType<typeof createD1Mock>) => [...mock.repositories.keys()].sort((a, b) => a - b);

describe('repositories payload projection', () => {
  it('serves only the fields the app reads and keeps the projected ETag stable', async () => {
    const mock = createD1Mock();
    await put(mock, { repositories: [REPOSITORY_ROW] });

    const response = await get(mock);
    const body = await response.json() as { repositories: Record<string, unknown>[]; total: number };

    expect(response.status).toBe(200);
    expect(body.total).toBe(1);
    expect(Object.keys(body.repositories[0]).sort()).toEqual(SERVED_FIELDS);
    expect(body.repositories[0].owner).toEqual({
      login: 'owner',
      avatar_url: 'https://avatars.githubusercontent.com/u/7?v=4',
    });

    const revalidated = await get(mock, { 'If-None-Match': String(response.headers.get('ETag')) });
    expect(revalidated.status).toBe(304);
  });

  it('unions concurrent pushes instead of replacing the stored set', async () => {
    const mock = createD1Mock();
    await put(mock, { repositories: [REPOSITORY_ROW] });
    // A second tab that never saw repo 42 pushes its own list; it must not
    // delete the first tab's star.
    await put(mock, { repositories: [{ id: 7, full_name: 'other/one' }] });

    expect(storedIds(mock)).toEqual([7, 42]);
  });

  it('deletes only the ids the client reports as removed', async () => {
    const mock = createD1Mock();
    await put(mock, { repositories: [REPOSITORY_ROW, { id: 7, full_name: 'other/one' }] });
    await put(mock, { repositories: [{ id: 7, full_name: 'other/one' }], removedIds: [42] });

    expect(storedIds(mock)).toEqual([7]);
  });

  it('replaces the stored set when a full sync is requested', async () => {
    const mock = createD1Mock();
    await put(mock, { repositories: [REPOSITORY_ROW, { id: 7, full_name: 'other/one' }] });
    await put(mock, { repositories: [{ id: 7, full_name: 'other/one' }], isFullSync: true });

    expect(storedIds(mock)).toEqual([7]);
  });

  it('skips rows without a numeric id instead of storing junk', async () => {
    const mock = createD1Mock();
    const response = await put(mock, { repositories: [{ id: 42, full_name: 'ok/repo' }, { full_name: 'no/id' }] });

    expect(response.status).toBe(200);
    expect(storedIds(mock)).toEqual([42]);
  });
});

describe('worker API authentication', () => {
  it('rejects requests without the shared secret', async () => {
    const mock = createD1Mock();
    const response = await worker.fetch(
      new Request('https://gsm.example/api/repositories'),
      env(mock),
      ctx,
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a wrong secret', async () => {
    const mock = createD1Mock();
    const response = await worker.fetch(
      new Request('https://gsm.example/api/repositories', { headers: { Authorization: 'Bearer nope' } }),
      env(mock),
      ctx,
    );

    expect(response.status).toBe(401);
  });

  it('enforces the default auth token when API_SECRET is not configured', async () => {
    const mock = createD1Mock();
    await put(mock, { repositories: [REPOSITORY_ROW] });

    const unauth = await worker.fetch(
      new Request('https://gsm.example/api/repositories'),
      env(mock, null),
      ctx,
    );
    expect(unauth.status).toBe(401);

    const authed = await worker.fetch(
      new Request('https://gsm.example/api/repositories', {
        headers: { Authorization: 'Bearer syquui123' },
      }),
      env(mock, null),
      ctx,
    );
    expect(authed.status).toBe(200);
    expect(await authed.json()).toMatchObject({ total: 1 });
  });

  it('keeps health and avatar public', async () => {
    const mock = createD1Mock();
    const health = await worker.fetch(new Request('https://gsm.example/api/health'), env(mock, null), ctx);
    expect(health.status).toBe(200);

    const avatar = await worker.fetch(new Request('https://gsm.example/api/avatar?u=https://evil.example/a.png'), env(mock, null), ctx);
    expect(avatar.status).toBe(400);
  });
});
