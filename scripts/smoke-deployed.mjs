#!/usr/bin/env node
/**
 * 一键冒烟：对已部署的 Worker 跑全部页面与接口。
 *
 *   npm run test:smoke                                  # 默认打生产域名
 *   SMOKE_BASE_URL=http://127.0.0.1:8787 npm run test:smoke
 *   SMOKE_API_SECRET=xxx npm run test:smoke             # 配了 API_SECRET 时
 *   npm run test:smoke -- --write                       # 额外验证写入回环
 *
 * 只做只读检查；--write 才会写一次 settings（用读到的原值回写，不改变数据）。
 */

const BASE = (process.env.SMOKE_BASE_URL || 'https://gsm.syquui.eu.org').replace(/\/+$/, '');
const SECRET = process.env.SMOKE_API_SECRET || '';
const WRITE = process.argv.includes('--write');

const SPA_ROUTES = ['/', '/gists', '/releases', '/forks', '/trending', '/settings'];

const results = [];
let currentGroup = '';

const group = (name) => {
  currentGroup = name;
};

const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail, group: currentGroup });
  const mark = ok === true ? '\u001B[32m✓\u001B[0m' : ok === 'skip' ? '\u001B[33m—\u001B[0m' : '\u001B[31m✗\u001B[0m';
  process.stdout.write(`${mark} ${name}${detail ? `  ${detail}` : ''}\n`);
};

const apiHeaders = (extra = {}) => ({
  ...(SECRET ? { Authorization: `Bearer ${SECRET}` } : {}),
  ...extra,
});

const fetchWithTimeout = async (url, init = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const getJson = async (path) => {
  const response = await fetchWithTimeout(`${BASE}${path}`, { headers: apiHeaders() });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { response, body };
};

const check = async (name, run) => {
  try {
    await run();
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error));
  }
};

const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

/** 页面层：每个 SPA 路由都要返回带 #root 的 HTML，且引用的入口资源可下载。 */
async function checkPages() {
  group('pages');
  const assets = new Set();
  for (const route of SPA_ROUTES) {
    await check(`GET ${route}`, async () => {
      const response = await fetchWithTimeout(`${BASE}${route}`);
      const html = await response.text();
      expect(response.status === 200, `status ${response.status}`);
      expect(/<div id="root">/.test(html), 'HTML 缺少 #root 挂载点');
      // 打包产物用相对路径引用（./assets/...），按路由层级还原成根路径。
      expect(/<script[^>]+src="\.?\/?assets\//.test(html), 'HTML 未引用打包脚本');
      for (const match of html.matchAll(/(?:src|href)="(\.?\/?assets\/[^"]+)"/g)) {
        assets.add(match[1].replace(/^\./, ''));
      }
      record(`GET ${route}`, true, `${response.status} ${html.length}B`);
    });
  }

  group('assets');
  const sample = [...assets].slice(0, 3);
  for (const asset of sample) {
    await check(`asset ${asset}`, async () => {
      const response = await fetchWithTimeout(`${BASE}${asset}`);
      expect(response.status === 200, `status ${response.status}`);
      expect(Number(response.headers.get('content-length') || 1) > 0, '空资源');
      record(`asset ${asset}`, true, `${response.status} ${response.headers.get('content-type') || ''}`);
    });
  }
  await check('GET /favicon.ico 重定向', async () => {
    const response = await fetchWithTimeout(`${BASE}/favicon.ico`, { redirect: 'manual' });
    expect([301, 302, 307, 308].includes(response.status), `status ${response.status}`);
    record('GET /favicon.ico 重定向', true, `→ ${response.headers.get('location')}`);
  });
}

/** 接口层：主数据读写接口都要返回预期形状。 */
async function checkApi() {
  group('api');

  await check('GET /api/health', async () => {
    const { response, body } = await getJson('/api/health');
    expect(response.status === 200, `status ${response.status}`);
    expect(body?.status === 'ok', `body ${JSON.stringify(body)}`);
    record('GET /api/health', true, body.mode || '');
  });

  let repositories = [];
  await check('GET /api/repositories', async () => {
    const { response, body } = await getJson('/api/repositories');
    expect(response.status === 200, `status ${response.status}`);
    expect(Array.isArray(body?.repositories), '缺少 repositories 数组');
    expect(body.total === body.repositories.length, `total ${body.total} ≠ ${body.repositories.length}`);
    const first = body.repositories[0];
    if (first) {
      expect(typeof first.id === 'number', '仓库缺少数字 id');
      expect(typeof first.full_name === 'string', '仓库缺少 full_name');
      expect(typeof first.owner?.avatar_url === 'string', '仓库缺少 owner.avatar_url');
    }
    repositories = body.repositories;
    record('GET /api/repositories', true, `${body.total} 条`);
  });

  await check('GET /api/session', async () => {
    const { response, body } = await getJson('/api/session');
    if (response.status === 503) {
      record('GET /api/session', 'skip', '未配置 GITHUB_TOKEN');
      return;
    }
    expect(response.status === 200, `status ${response.status}`);
    expect(typeof body?.login === 'string', `body ${JSON.stringify(body).slice(0, 120)}`);
    record('GET /api/session', true, body.login);
  });

  await check('GET /api/releases', async () => {
    const { response, body } = await getJson('/api/releases');
    expect(response.status === 200, `status ${response.status}`);
    const list = Array.isArray(body) ? body : body?.releases;
    expect(Array.isArray(list), `body ${JSON.stringify(body).slice(0, 120)}`);
    record('GET /api/releases', true, `${list.length} 条`);
  });

  await check('GET /api/settings', async () => {
    const { response, body } = await getJson('/api/settings');
    expect(response.status === 200, `status ${response.status}`);
    expect(typeof body === 'object' && body !== null, 'body 不是对象');
    expect(!('github_token' in body), 'settings 回传了 github_token');
    record('GET /api/settings', true, `${Object.keys(body).length} 个键`);
  });

  for (const path of ['/api/configs/ai', '/api/configs/webdav', '/api/configs/embedding']) {
    await check(`GET ${path}`, async () => {
      const { response, body } = await getJson(path);
      expect(response.status === 200, `status ${response.status}`);
      const list = Array.isArray(body) ? body : [body];
      // 前端把缺失的 apiKey 当 decrypt_failed，所以这里必须原样回传。
      expect(!list.some((item) => item && 'hasApiKey' in item), '仍在返回 hasApiKey 而不是 apiKey');
      record(`GET ${path}`, true, `${Array.isArray(body) ? body.length : 1} 条`);
    });
  }

  await check('GET /api/configs/vector-search', async () => {
    const { response, body } = await getJson('/api/configs/vector-search');
    expect(response.status === 200, `status ${response.status}`);
    record('GET /api/configs/vector-search', true, JSON.stringify(body).slice(0, 60));
  });

  await check('GET /api/discovery-analyses', async () => {
    const { response, body } = await getJson('/api/discovery-analyses');
    expect(response.status === 200, `status ${response.status}`);
    expect(typeof body === 'object' && body !== null, 'body 不是对象');
    record('GET /api/discovery-analyses', true, `${Object.keys(body).length} 条`);
  });

  await check('GET /api/settings/rpc-download', async () => {
    const { response, body } = await getJson('/api/settings/rpc-download');
    expect(response.status === 200, `status ${response.status}`);
    expect(typeof body?.enabled === 'boolean', `body ${JSON.stringify(body)}`);
    record('GET /api/settings/rpc-download', true, `enabled=${body.enabled}`);
  });

  group('search');
  await check('POST /api/search/repositories', async () => {
    const response = await fetchWithTimeout(`${BASE}/api/search/repositories`, {
      method: 'POST',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ query: 'react', limit: 10 }),
    });
    const body = await response.json();
    expect(response.status === 200, `status ${response.status}`);
    expect(Array.isArray(body.items), '缺少 items 数组');
    // bm25 用错别名时这里会退化成 field-fallback，且不报错。
    expect(body.source === 'fts', `检索路径退化为 ${body.source}`);
    record('POST /api/search/repositories (react)', true, `${body.items.length}/${body.total} 条 · ${body.quality}`);
  });

  if (repositories.length > 0) {
    const sample = repositories.find((repo) => repo.full_name?.includes('/')) || repositories[0];
    await check('POST /api/search/repositories 命中已收录仓库', async () => {
      const response = await fetchWithTimeout(`${BASE}/api/search/repositories`, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ query: sample.full_name, limit: 5 }),
      });
      const body = await response.json();
      expect(response.status === 200, `status ${response.status}`);
      expect(body.items.some((item) => item.id === sample.id), `${sample.full_name} 搜不到自己`);
      record('POST /api/search/repositories 命中已收录仓库', true, sample.full_name);
    });
  }

  await check('GET /api/search/vector/status', async () => {
    const { response, body } = await getJson('/api/search/vector/status');
    if (response.status === 503) {
      record('GET /api/search/vector/status', 'skip', '未绑定 Vectorize');
      return;
    }
    expect(response.status === 200, `status ${response.status}`);
    record('GET /api/search/vector/status', true, JSON.stringify(body).slice(0, 60));
  });

  group('avatar');
  const avatarCase = async (name, target, expectedStatus) => {
    await check(name, async () => {
      const response = await fetchWithTimeout(`${BASE}/api/avatar?u=${encodeURIComponent(target)}`);
      expect(response.status === expectedStatus, `status ${response.status}`);
      if (expectedStatus === 200) {
        expect((response.headers.get('content-type') || '').startsWith('image/'), 'content-type 不是图片');
      }
      record(name, true, `${response.status} ${response.headers.get('content-type') || ''}`);
    });
  };
  const owner = repositories[0]?.owner?.login;
  if (owner) {
    await avatarCase(`头像 github.com/${owner}.png`, `https://github.com/${owner}.png`, 200);
  }
  await avatarCase('头像 avatars.githubusercontent.com', 'https://avatars.githubusercontent.com/u/39087231?v=4', 200);
  await avatarCase('头像 拒绝 release 包路径', 'https://github.com/owner/repo/releases/download/v1/a.zip', 400);
  await avatarCase('头像 拒绝非 GitHub 域名', 'https://evil.example/u/1.png', 400);
}

/** 写入回环：用读到的原值回写，验证 PUT 通路且不改数据。 */
async function checkWrite() {
  group('write');
  await check('PUT /api/settings 回环', async () => {
    const before = await getJson('/api/settings');
    expect(before.response.status === 200, `读取失败 ${before.response.status}`);
    const response = await fetchWithTimeout(`${BASE}/api/settings`, {
      method: 'PUT',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(before.body),
    });
    expect([200, 204].includes(response.status), `写入失败 ${response.status}`);
    const after = await getJson('/api/settings');
    expect(JSON.stringify(after.body) === JSON.stringify(before.body), '回写后内容不一致');
    record('PUT /api/settings 回环', true, `${Object.keys(after.body).length} 个键未变`);
  });

  await check('PUT /api/settings/rpc-download 回环', async () => {
    const before = await getJson('/api/settings/rpc-download');
    const payload = { enabled: before.body.enabled, host: before.body.host, port: before.body.port };
    const response = await fetchWithTimeout(`${BASE}/api/settings/rpc-download`, {
      method: 'PUT',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    expect(response.status === 200, `写入失败 ${response.status}`);
    const after = await getJson('/api/settings/rpc-download');
    expect(after.body.enabled === before.body.enabled && after.body.host === before.body.host, '回写后内容不一致');
    record('PUT /api/settings/rpc-download 回环', true, `enabled=${after.body.enabled}`);
  });
}

async function main() {
  process.stdout.write(`\n冒烟目标 ${BASE}${SECRET ? ' (带 API_SECRET)' : ''}\n\n`);
  await checkPages();
  await checkApi();
  if (WRITE) await checkWrite();

  const failed = results.filter((item) => item.ok === false);
  const skipped = results.filter((item) => item.ok === 'skip');
  process.stdout.write(`\n共 ${results.length} 项：通过 ${results.length - failed.length - skipped.length}，跳过 ${skipped.length}，失败 ${failed.length}\n`);
  if (failed.length > 0) {
    process.stdout.write('\n失败明细：\n');
    for (const item of failed) process.stdout.write(`  - ${item.name}: ${item.detail}\n`);
    process.exit(1);
  }
  process.stdout.write('全部通过\n\n');
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
