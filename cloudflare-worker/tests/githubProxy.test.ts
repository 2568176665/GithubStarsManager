import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';

const TEST_SECRET = 'test-secret';
const authHeaders = (extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${TEST_SECRET}`, ...extra });

const createD1Mock = () => {
  let value: string | null = null;

  return {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        first: async <T>() => {
          if (sql.startsWith('SELECT')) return (value ? { value } : null) as T | null;
          return null;
        },
        run: async () => {
          value = String(args[1]);
          return { success: true };
        },
      }),
    }),
  } as never;
};

describe('Cloudflare Worker GitHub proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('serializes an object GraphQL body before forwarding it upstream', async () => {
    const upstreamFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { viewer: { login: 'test' } } }), {
        status: 200,
        headers: authHeaders({ 'Content-Type': 'application/json' }),
      })
    );
    vi.stubGlobal('fetch', upstreamFetch);

    const graphQLBody = { query: 'query { viewer { login } }', variables: {} };
    const response = await worker.fetch(
      new Request('https://gsm.example/api/proxy/github/graphql', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: graphQLBody }),
      }),
      { GITHUB_TOKEN: 'worker-token', API_SECRET: TEST_SECRET } as never
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(upstreamFetch).toHaveBeenCalledWith(
      'https://api.github.com/graphql',
      expect.objectContaining({ body: JSON.stringify(graphQLBody) })
    );
  });

  it('returns 404 instead of 500 when a static asset binding is unavailable', async () => {
    const response = await worker.fetch(
      new Request('https://gsm.example/icon-rounded-light.svg'),
      {} as never
    );

    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Not Found');
  });

  it('persists AI configs in D1 and reads them back without AI environment variables', async () => {
    const env = { DB: createD1Mock(), API_SECRET: TEST_SECRET } as never;
    const config = {
      id: 'ai-1',
      name: 'D1 AI',
      apiType: 'openai-compatible',
      baseUrl: 'https://ai.example/v1/chat/completions',
      apiKey: 'd1-secret',
      model: 'd1-model',
      isActive: true,
    };

    const saveResponse = await worker.fetch(
      new Request('https://gsm.example/api/configs/ai/bulk', {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ configs: [config] }),
      }),
      env
    );
    expect(saveResponse.status).toBe(200);

    const readResponse = await worker.fetch(
      new Request('https://gsm.example/api/configs/ai', { headers: authHeaders() }),
      env
    );
    expect(readResponse.status).toBe(200);
    expect(readResponse.headers.get('Cache-Control')).toBe('no-store, no-cache, must-revalidate');
    expect(readResponse.headers.get('Vary')).toContain('Authorization');
    expect(readResponse.headers.get('ETag')).toBeNull();
    // The client protocol treats a missing apiKey as a decrypt failure, so the
    // read has to answer with the stored config unchanged.
    expect(await readResponse.json()).toEqual([config]);
  });

  it('proxies AI requests using the persisted D1 config', async () => {
    const env = { DB: createD1Mock(), API_SECRET: TEST_SECRET } as never;
    const upstreamFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: authHeaders({ 'Content-Type': 'application/json' }),
      })
    );
    vi.stubGlobal('fetch', upstreamFetch);

    await worker.fetch(
      new Request('https://gsm.example/api/configs/ai/bulk', {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          configs: [{
            id: 'ai-1',
            name: 'D1 AI',
            apiType: 'openai-compatible',
            baseUrl: 'https://ai.example/v1/chat/completions',
            apiKey: 'd1-secret',
            model: 'd1-model',
            isActive: true,
          }],
        }),
      }),
      env
    );

    const response = await worker.fetch(
      new Request('https://gsm.example/api/proxy/ai', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ configId: 'ai-1', body: { messages: [{ role: 'user', content: 'hello' }] } }),
      }),
      env
    );

    expect(response.status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledWith(
      'https://ai.example/v1/chat/completions',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer d1-secret' }),
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }], model: 'd1-model' }),
        redirect: 'manual',
      })
    );
  });

  it('sends Gemini API keys via header without putting them in the URL', async () => {
    const env = { DB: createD1Mock(), API_SECRET: TEST_SECRET } as never;
    const upstreamFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ candidates: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', upstreamFetch);

    const response = await worker.fetch(
      new Request('https://gsm.example/api/proxy/ai', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          config: {
            id: 'gemini-1',
            apiType: 'gemini',
            baseUrl: 'https://generativelanguage.googleapis.com',
            apiKey: 'gemini-secret',
            model: 'models/gemini-2.5-flash',
          },
          body: { contents: [] },
        }),
      }),
      env
    );

    expect(response.status).toBe(200);
    const [calledUrl, calledInit] = upstreamFetch.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(calledUrl).not.toContain('gemini-secret');
    expect((calledInit.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-secret');
  });

  it('strips credential headers on cross-origin AI proxy redirects', async () => {
    const env = { DB: createD1Mock(), API_SECRET: TEST_SECRET } as never;
    const upstreamFetch = vi.fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 307,
          headers: { Location: 'https://other.example/v1/chat/completions' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', upstreamFetch);

    const response = await worker.fetch(
      new Request('https://gsm.example/api/proxy/ai', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          config: {
            id: 'ai-redir',
            apiType: 'openai-compatible',
            baseUrl: 'https://ai.example/v1/chat/completions',
            apiKey: 'secret-token',
            model: 'gpt-test',
          },
          body: { messages: [] },
        }),
      }),
      env
    );

    expect(response.status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledTimes(2);
    const [, secondInit] = upstreamFetch.mock.calls[1] as [string, RequestInit];
    const secondHeaders = secondInit.headers as Record<string, string>;
    expect(secondHeaders.Authorization).toBeUndefined();
    expect(secondHeaders['x-api-key']).toBeUndefined();
    expect(secondHeaders['x-goog-api-key']).toBeUndefined();
  });

  it('disables HTTP caching for webdav and embedding config reads', async () => {
    const env = { DB: createD1Mock(), API_SECRET: TEST_SECRET } as never;
    const response = await worker.fetch(
      new Request('https://gsm.example/api/configs/webdav', { headers: authHeaders() }),
      env
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store, no-cache, must-revalidate');
    expect(response.headers.get('Vary')).toContain('Authorization');
    expect(response.headers.get('ETag')).toBeNull();
  });

  it('proxies GitHub avatars but refuses other github.com paths', async () => {
    const upstreamFetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Content-Length': '3' },
      })
    );
    vi.stubGlobal('fetch', upstreamFetch);
    const env = { DB: createD1Mock(), API_SECRET: TEST_SECRET } as never;
    const avatar = (target: string) => worker.fetch(
      new Request(`https://gsm.example/api/avatar?u=${encodeURIComponent(target)}`),
      env,
    );

    expect((await avatar('https://github.com/RinDig.png')).status).toBe(200);
    expect((await avatar('https://avatars.githubusercontent.com/u/7?v=4')).status).toBe(200);
    expect((await avatar('https://github.com/u/39087231')).status).toBe(200);

    // Release archives and other repositories paths must not become a proxy.
    expect((await avatar('https://github.com/owner/repo/releases/download/v1/a.zip')).status).toBe(400);
    expect((await avatar('https://evil.example/RinDig.png')).status).toBe(400);
    expect(upstreamFetch).toHaveBeenCalledTimes(3);
  });

  it('persists the complete settings snapshot in D1 without the GitHub token', async () => {
    const env = { DB: createD1Mock(), API_SECRET: TEST_SECRET } as never;

    const response = await worker.fetch(
      new Request('https://gsm.example/api/settings', {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          github_token: 'must-not-be-stored',
          theme: 'dark',
          discoveryRepos: { trending: [{ id: 1 }] },
          proxyConfig: { enabled: true, password: 'proxy-secret' },
        }),
      }),
      env,
    );

    expect(response.status).toBe(200);

    const persisted = await worker.fetch(
      new Request('https://gsm.example/api/settings', { headers: authHeaders() }),
      env,
    );
    const settings = await persisted.json() as Record<string, unknown>;

    // Deprecated runtime settings are dropped on write, so a plain GET must not
    // have to rewrite the row to return the sanitized snapshot.
    expect(settings).toEqual({
      theme: 'dark',
      discoveryRepos: { trending: [{ id: 1 }] },
    });
    expect(settings).not.toHaveProperty('github_token');
  });
});
