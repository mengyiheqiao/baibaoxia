'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { removeTree } = require('../lib/fsx.js');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

describe('server.js & box.html security integration', () => {
  let child, port, dataDir, baseUrl, key;

  before(async () => {
    port = await freePort();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbx-srv-'));
    baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      env: { ...process.env, BAIBAO_DATA: dataDir, BAIBAO_PORT: String(port), BAIBAO_NO_OPEN: '1', BAIBAO_TEMP: '1' },
      stdio: 'pipe',
    });
    // Wait until /api/version responds
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(baseUrl + '/api/version');
        if (r.ok) break;
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    key = fs.readFileSync(path.join(dataDir, '.访问钥匙'), 'utf8').trim();
  });

  after(async () => {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise(r => child.once('exit', () => r()));
    }
    if (dataDir) try { removeTree(dataDir); } catch {}
  });

  it('box.html and docs/box/index.html are hardened and identical', () => {
    const a = fs.readFileSync(path.join(ROOT, 'public', 'box.html'));
    const b = fs.readFileSync(path.join(ROOT, 'docs', 'box', 'index.html'));
    assert.equal(Buffer.compare(a, b), 0);
    const s = a.toString('utf8');
    assert.ok(s.includes('http-equiv="Content-Security-Policy"'));
    assert.ok(s.includes('isLocalHost'));
    assert.ok(s.includes('validScrypt'));
    assert.ok(s.includes('safeHttpUrl'));
  });

  it('returns matching version and strict CSP on /', async () => {
    const v = await (await fetch(baseUrl + '/api/version')).json();
    assert.equal(v.version, pkg.version);
    const r = await fetch(baseUrl + '/', { headers: { 'X-Baibao-Key': key } });
    assert.equal(r.status, 200);
    const csp = r.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("script-src 'self'"), 'missing script-src: ' + csp);
    assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), 'unsafe-inline allowed in script-src: ' + csp);
  });

  it('rejects javascript: URL in POST /api/tools', async () => {
    const r = await (await fetch(baseUrl + '/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Baibao': '1', 'X-Baibao-Key': key },
      body: JSON.stringify({ name: 'badlink', type: 'link', url: 'javascript:alert(1)' }),
    })).json();
    assert.equal(r.ok, false);
  });

  it('sanitizes tampered PDF annot JSON on GET /api/pdfnotes', async () => {
    const filesDir = path.join(dataDir, '记忆区', '资料');
    const annotsDir = path.join(dataDir, '记忆区', '批注');
    fs.mkdirSync(filesDir, { recursive: true });
    fs.mkdirSync(annotsDir, { recursive: true });
    fs.writeFileSync(path.join(filesDir, 't.pdf'), '%PDF-1.4\n%%EOF\n');
    fs.writeFileSync(path.join(annotsDir, 't.pdf.json'), JSON.stringify({
      v: 1, file: 't.pdf', rev: 1, writeToFile: false,
      items: [{ id: 'a1', type: 'note', page: 1, color: 'yellow" onclick="x', at: [10, 20], note: 'ok' }, { id: 'bad/id', type: 'note', page: 1, at: [1, 2] }],
    }));
    const r = await (await fetch(baseUrl + '/api/pdfnotes?name=t.pdf', { headers: { 'X-Baibao-Key': key } })).json();
    assert.equal(r.ok, true);
    assert.equal(r.items.length, 1);
    assert.equal(r.items[0].color, 'yellow');
  });

  it('executes confirmed butler actions via POST /api/butler/action', async () => {
    const r1 = await (await fetch(baseUrl + '/api/butler/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Baibao': '1', 'X-Baibao-Key': key },
      body: JSON.stringify({ type: 'create_note', title: '确认笔记', text: '# 确认笔记\n正文', page: '测试活页' }),
    })).json();
    assert.equal(r1.ok, true);
    assert.equal(r1.page, '测试活页');
    assert.ok(fs.existsSync(path.join(dataDir, '记忆区', r1.id + '.md')));
  });

  it('streams kit uploads via POST /api/tools/:id/kit', async () => {
    const c = await (await fetch(baseUrl + '/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Baibao': '1', 'X-Baibao-Key': key },
      body: JSON.stringify({ name: 'KitApp', type: 'program', program: 'KitApp.exe' }),
    })).json();
    assert.equal(c.ok, true);
    const payload = Buffer.alloc(128 * 1024, 0x41);
    const up = await (await fetch(baseUrl + '/api/tools/KitApp/kit?name=setup.bin', {
      method: 'POST',
      headers: { 'X-Baibao': '1', 'X-Baibao-Key': key },
      body: payload,
    })).json();
    assert.equal(up.ok, true);
    assert.equal(fs.readFileSync(path.join(dataDir, '工具安装包', 'KitApp', 'setup.bin')).length, payload.length);
  });
});
