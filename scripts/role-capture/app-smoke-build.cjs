// Isolated synthetic App bundle and loopback-only static server. No browser download or production entry.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const web = path.resolve(__dirname, '../../web');
const entry = 'src/test/browser-smoke.html';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.webp': 'image/webp', '.wasm': 'application/wasm' };
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' data: blob:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'";

async function buildFixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'coach-app-smoke-'));
  try {
    const resolveWeb = createRequire(path.join(web, 'package.json'));
    const { build, loadConfigFromFile } = await import(pathToFileURL(resolveWeb.resolve('vite')).href);
    const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, path.join(web, 'vite.config.ts'));
    assert.ok(loaded?.config.test?.alias, 'Existing fake Supabase test alias is required');
    const { test, server, ...base } = loaded.config;
    // Use the real transforms and asset rules, but explicitly replace all production HTML inputs.
    const isolation = {
      name: 'coach-smoke-isolation',
      generateBundle(_options, bundle) {
        const modules = Object.values(bundle).filter(x => x.type === 'chunk').flatMap(x => Object.keys(x.modules)).map(x => x.replaceAll('\\', '/'));
        assert.ok(modules.some(x => x.endsWith('/src/test/fakeSupabase.ts')), 'The fake Supabase must be bundled');
        assert.ok(modules.some(x => x.endsWith('/src/main.tsx')), 'The real App main must be bundled');
        assert.ok(modules.some(x => x.endsWith('/src/App.tsx')), 'The real App must be bundled');
        assert.ok(!modules.some(x => /\/src\/lib\/supabase\.ts(?:\?|$)|\/node_modules\/@supabase\//.test(x)), 'A real Supabase client must never enter the synthetic bundle');
      },
    };
    await build({ ...base, root: web, configFile: false, envDir: false, envPrefix: 'COACH_SMOKE_UNUSED_',
      plugins: [...(base.plugins ?? []), isolation], resolve: { ...base.resolve, alias: test.alias },
      build: { ...base.build, outDir: dir, emptyOutDir: true, rollupOptions: { ...base.build?.rollupOptions, input: { smoke: path.join(web, entry) } } },
    });
    assert.ok((await fs.stat(path.join(dir, entry))).isFile());
    for (const name of ['index.html', 'camp.html', 'card.html']) {
      await assert.rejects(fs.stat(path.join(dir, name)), { code: 'ENOENT' }, `No production HTML entry: ${name}`);
    }
    return dir;
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
}

async function serveFixture(dir) {
  const server = http.createServer(async (req, res) => {
    // Serve only files from our ephemeral static fixture build, never a proxy.
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      const filename = path.resolve(dir, '.' + decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname));
      if (!filename.startsWith(dir + path.sep)) { res.writeHead(404).end(); return; }
      const bytes = await fs.readFile(filename);
      res.writeHead(200, { 'Content-Type': mime[path.extname(filename)] ?? 'application/octet-stream', 'Content-Security-Policy': csp, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, entry: `${origin}/${entry}`, close: () => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())) };
}

// Node-only safety test: no actual external fetch. The forwarding delegate only records calls.
async function verifyNetworkFence() {
  const { createSmokeNetwork, SMOKE_INIT_DATA, SMOKE_USERNAME_URL } = await import(pathToFileURL(path.join(web, 'src/test/browser-smoke.network.ts')).href);
  const origin = 'http://127.0.0.1:1', forwarded = [];
  const forward = async request => { forwarded.push([request.method, request.url]); return new Response('loopback'); };
  const network = createSmokeNetwork(origin, true, forward);
  const auth = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const expected = { initData: SMOKE_INIT_DATA, username_only: true };
  // Wrong body, wrong URL, wrong method, and unexpected external or local mutation are refused before forwarding.
  await assert.rejects(network.fetch(SMOKE_USERNAME_URL, auth({ ...expected, extra: true })));
  await assert.rejects(network.fetch(SMOKE_USERNAME_URL + '?extra=1', auth(expected)));
  await assert.rejects(network.fetch(SMOKE_USERNAME_URL));
  await assert.rejects(network.fetch('https://example.invalid/'));
  await assert.rejects(network.fetch(origin + '/mutation', { method: 'POST' }));
  const reply = await network.fetch(SMOKE_USERNAME_URL, auth(expected));
  assert.deepEqual(await reply.json(), { shared: false });
  await assert.rejects(network.fetch(SMOKE_USERNAME_URL, auth(expected)), 'Second synthetic username sync must not be accepted');
  assert.equal(await (await network.fetch(origin + '/asset.js')).text(), 'loopback');
  assert.deepEqual(forwarded, [['GET', origin + '/asset.js']]);
  assert.equal(network.status().usernameOnlyCalls, 1);
  assert.equal(network.status().denied.length, 6);
  const ordinary = createSmokeNetwork(origin, false, forward);
  await assert.rejects(ordinary.fetch(SMOKE_USERNAME_URL, auth(expected)));
  assert.equal(ordinary.status().usernameOnlyCalls, 0);
  assert.deepEqual(forwarded, [['GET', origin + '/asset.js']]);
  const concurrentForwarded = [];
  const concurrent = createSmokeNetwork(origin, true, async request => { concurrentForwarded.push(request.url); return new Response('unexpected'); });
  const simultaneous = await Promise.allSettled([
    concurrent.fetch(SMOKE_USERNAME_URL, auth(expected)),
    concurrent.fetch(SMOKE_USERNAME_URL, auth(expected)),
  ]);
  const successes = simultaneous.filter(result => result.status === 'fulfilled');
  assert.equal(successes.length, 1);
  assert.equal(simultaneous.filter(result => result.status === 'rejected').length, 1);
  assert.deepEqual(await successes[0].value.json(), { shared: false });
  assert.equal(concurrent.status().usernameOnlyCalls, 1);
  assert.equal(concurrent.status().denied.length, 1);
  assert.deepEqual(concurrentForwarded, []);
  console.log('Synthetic exact username-only network fence verified (no external requests)');
}

async function verify() {
  await verifyNetworkFence();
  const dir = await buildFixture();
  let host;
  try {
    host = await serveFixture(dir);
    const r = await fetch(host.entry);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-security-policy'), csp);
    const html = await r.text();
    assert.match(html, /viewport-fit=cover/);
    assert.doesNotMatch(html, /https?:\/\//);
    const js = [...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map(x => x[1]);
    assert.equal(js.length, 1);
    const script = new URL(js[0], host.entry);
    assert.equal(script.origin, host.origin);
    assert.equal((await fetch(script)).status, 200);
    assert.equal((await fetch(host.origin + '/index.html')).status, 404);
    assert.equal((await fetch(host.entry, { method: 'POST' })).status, 405);
    console.log('Synthetic smoke bundle and loopback serving verified (browser not run)');
  } finally {
    await host?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
if (require.main === module) verify().catch(err => { console.error(err); process.exitCode = 1; });
module.exports = { buildFixture, serveFixture };
