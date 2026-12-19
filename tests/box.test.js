'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const boxLib = require('../lib/box.js');
const { removeTree } = require('../lib/fsx.js');

const temps = [];
const servers = [];
const tmpDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bbx-box-')); temps.push(d); return d; };
after(async () => {
  await Promise.all(servers.map(s => new Promise(r => s.close(() => r()))));
  for (const d of temps) try { removeTree(d); } catch {}
});

function startMockGh(state) {
  const shaOf = b => crypto.createHash('sha1').update(b).digest('hex');
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const u = req.url;
      if (req.method === 'GET' && /\/git\/ref\/heads\/main$/.test(u)) {
        return send(200, { object: { sha: state.head } });
      }
      if (req.method === 'GET' && /\/git\/commits\//.test(u)) {
        const s = u.split('/').pop();
        return send(200, { tree: { sha: state.commits.get(s).tree } });
      }
      if (req.method === 'GET' && /\/git\/trees\//.test(u)) {
        const s = u.split('/').pop();
        return send(200, { tree: state.trees.get(s) || [] });
      }
      if (req.method === 'GET' && /\/git\/blobs\//.test(u)) {
        const s = u.split('/').pop();
        if (state.failGetBlob && state.failGetBlob(s)) return send(500, { message: 'boom' });
        const buf = state.blobs.get(s);
        if (!buf) return send(404, { message: 'missing' });
        return send(200, { content: buf.toString('base64'), encoding: 'base64' });
      }
      if (req.method === 'POST' && /\/git\/blobs$/.test(u)) {
        state.blobUploads++;
        const buf = Buffer.from(body.content, 'base64');
        const s = shaOf(Buffer.concat([Buffer.from(String(state.blobs.size) + ':'), buf]));
        state.blobs.set(s, buf);
        return send(201, { sha: s });
      }
      if (req.method === 'POST' && /\/git\/trees$/.test(u)) {
        const base = state.trees.get(body.base_tree) || [];
        const mp = new Map(base.map(e => [e.path, e]));
        for (const ch of body.tree) {
          if (ch.sha === null) mp.delete(ch.path);
          else mp.set(ch.path, { path: ch.path, mode: ch.mode, type: ch.type, sha: ch.sha });
        }
        const tsha = shaOf(JSON.stringify([...mp.values()]));
        state.trees.set(tsha, [...mp.values()]);
        return send(201, { sha: tsha });
      }
      if (req.method === 'POST' && /\/git\/commits$/.test(u)) {
        const csha = shaOf(body.tree + ':' + Date.now() + ':' + Math.random());
        state.commits.set(csha, { tree: body.tree });
        return send(201, { sha: csha });
      }
      if (req.method === 'PATCH' && /\/git\/refs\/heads\/main$/.test(u)) {
        if (state.rejectPatchOnce) {
          state.rejectPatchOnce = false;
          return send(422, { message: 'not fast forward' });
        }
        state.head = body.sha;
        return send(200, { object: { sha: body.sha } });
      }
      send(404, { message: 'not found ' + req.method + ' ' + u });
    });
  });
  servers.push(srv);
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${srv.address().port}`)));
}

describe('lib/box.js', () => {
  it('validates repo format, crypto round-trip, merge helpers, and scrypt bounds', () => {
    assert.equal(boxLib.parseRepo('https://github.com/alice/my-box.git'), 'alice/my-box');
    assert.equal(boxLib.parseRepo('invalid'), '');
    const key = crypto.randomBytes(32);
    const plain = Buffer.from('百宝匣加密测试');
    assert.deepEqual(boxLib.decrypt(key, boxLib.encrypt(key, plain)), plain);
    assert.deepEqual(boxLib.mergeMap({ a: 1, b: 2 }, { a: 10, b: 2 }, { a: 1, b: 20, c: 3 }), { a: 10, b: 20, c: 3 });
    assert.throws(() => boxLib.validateScryptParams({ N: 1 << 24, r: 8, p: 1 }));
    assert.throws(() => boxLib.validateScryptParams({ N: 3000, r: 8, p: 1 }));
    assert.throws(() => boxLib.validateScryptParams({ N: 1024, r: 99, p: 1 }));
  });

  it('reuses uploaded chunk blobs on commit conflict retry and defers conflict rename on download failure', async () => {
    // Load a fresh copy of lib/box.js pointed at a mock GitHub API
    const state = { head: 'c0', blobs: new Map(), trees: new Map([['t0', []]]), commits: new Map([['c0', { tree: 't0' }]]), blobUploads: 0, rejectPatchOnce: true };
    const apiUrl = await startMockGh(state);
    process.env.BAIBAO_GITHUB_API = apiUrl;
    const modPath = require.resolve('../lib/box.js');
    delete require.cache[modPath];
    const mockBox = require('../lib/box.js');

    const root = tmpDir();
    const pocket = path.join(root, 'pocket');
    const stDir = path.join(root, 'state');
    fs.mkdirSync(pocket, { recursive: true });
    fs.writeFileSync(path.join(pocket, 'a.txt'), 'hello world');
    const key = crypto.randomBytes(32);
    let conf = { repo: 'alice/box', token: 'tok', branch: 'main', key: key.toString('base64'), device: 'PC1', sync: {} };

    const box = mockBox.createBox({
      stateDir: stDir,
      getConf: () => conf,
      setConf: c => { conf = c; },
      proxy: () => '',
      areas: () => [{ key: 'pocket', dir: pocket, deep: false, auto: 20 * 1024 * 1024, trash: abs => fs.unlinkSync(abs) }],
    });
    const r = await box.sync('test');
    assert.equal(r.ok, true);
    // 1 data blob + 1 manifest on round 1, then ONLY 1 manifest on retry (no duplicate data blob upload!)
    assert.equal(state.blobUploads, 3);

    // Second client with same filename "a.txt" (different content) where download fails -> must NOT rename local file
    const root2 = tmpDir();
    const pocket2 = path.join(root2, 'pocket');
    const stDir2 = path.join(root2, 'state');
    fs.mkdirSync(pocket2, { recursive: true });
    fs.writeFileSync(path.join(pocket2, 'a.txt'), 'local version');
    const origBlobs = [...state.blobs.keys()];
    state.failGetBlob = sha => sha === origBlobs[0]; // fail downloading data chunk
    let conf2 = { repo: 'alice/box', token: 'tok', branch: 'main', key: key.toString('base64'), device: 'PC2', sync: {} };
    const box2 = mockBox.createBox({
      stateDir: stDir2,
      getConf: () => conf2,
      setConf: c => { conf2 = c; },
      proxy: () => '',
      areas: () => [{ key: 'pocket', dir: pocket2, deep: false, auto: 20 * 1024 * 1024, trash: abs => fs.unlinkSync(abs) }],
    });
    const r2 = await box2.sync('test');
    assert.equal(r2.ok, false);
    assert.equal(fs.readFileSync(path.join(pocket2, 'a.txt'), 'utf8'), 'local version');
    assert.deepEqual(fs.readdirSync(pocket2), ['a.txt']);
  });
});
