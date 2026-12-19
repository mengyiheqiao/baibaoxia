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

describe('memory, tasks, wikilinks, search, and clip APIs', () => {
  let child, port, dataDir, baseUrl, key;
  const hdr = (extra = {}) => ({ 'X-Baibao': '1', 'X-Baibao-Key': key, 'Content-Type': 'application/json', ...extra });

  before(async () => {
    port = await freePort();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbx-mem-'));
    baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      env: { ...process.env, BAIBAO_DATA: dataDir, BAIBAO_PORT: String(port), BAIBAO_NO_OPEN: '1', BAIBAO_TEMP: '1' },
      stdio: 'pipe',
    });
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

  it('creates blank and guide notes, toggles tasks, lists todos, and computes backlinks', async () => {
    const b1 = await (await fetch(baseUrl + '/api/new-note', {
      method: 'POST', headers: hdr(),
      body: JSON.stringify({ title: '目标笔记', tpl: 'blank' }),
    })).json();
    assert.equal(b1.ok, true);
    const b1Data = await (await fetch(baseUrl + '/api/notes/' + encodeURIComponent(b1.id), { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(!b1Data.text.includes('## 速查'), 'blank template should omit guide sections');

    const b2 = await (await fetch(baseUrl + '/api/new-note', {
      method: 'POST', headers: hdr(),
      body: JSON.stringify({ title: '计划笔记', tpl: 'guide' }),
    })).json();
    assert.equal(b2.ok, true);
    const b2Initial = await (await fetch(baseUrl + '/api/notes/' + encodeURIComponent(b2.id), { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(b2Initial.text.includes('## 速查'));

    const put = await (await fetch(baseUrl + '/api/notes/' + encodeURIComponent(b2.id), {
      method: 'PUT', headers: hdr(),
      body: JSON.stringify({ text: '# 计划笔记\n标签: 工作, 规划\n\n- [ ] 第一件事\n- [x] 已完成\n\n参考 [[目标笔记]]。\n' }),
    })).json();
    assert.equal(put.ok, true);

    const todos1 = await (await fetch(baseUrl + '/api/todos', { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(todos1.items.some(it => it.id === b2.id && it.text === '第一件事' && it.idx === 0));

    const tog = await (await fetch(baseUrl + '/api/notes/' + encodeURIComponent(b2.id) + '/task', {
      method: 'POST', headers: hdr(),
      body: JSON.stringify({ idx: 0 }),
    })).json();
    assert.equal(tog.ok, true);
    assert.equal(tog.done, true);
    assert.ok(tog.text.includes('- [x] 第一件事'));

    const todos2 = await (await fetch(baseUrl + '/api/todos', { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(!todos2.items.some(it => it.id === b2.id && it.text === '第一件事'));

    const b1Back = await (await fetch(baseUrl + '/api/notes/' + encodeURIComponent(b1.id), { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(b1Back.backlinks.some(bl => bl.id === b2.id));
  });

  it('supports tag: search filter and pocket filename search', async () => {
    const pocketDir = path.join(dataDir, '随身口袋');
    fs.mkdirSync(pocketDir, { recursive: true });
    fs.writeFileSync(path.join(pocketDir, '季度总结报告.txt'), 'hi');

    const tagRes = await (await fetch(baseUrl + '/api/search?q=' + encodeURIComponent('tag:规划'), { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(tagRes.notes.some(n => n.title === '计划笔记'));

    const pkRes = await (await fetch(baseUrl + '/api/search?q=' + encodeURIComponent('季度总结'), { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(pkRes.pocket.some(p => p.name === '季度总结报告.txt'));
  });

  it('supports POST /api/clip with custom page and tags', async () => {
    const pg = await (await fetch(baseUrl + '/api/pages', {
      method: 'POST', headers: hdr(),
      body: JSON.stringify({ action: 'create', name: '技术收藏' }),
    })).json();
    assert.equal(pg.ok, true);

    const cl = await (await fetch(baseUrl + '/api/clip', {
      method: 'POST', headers: hdr(),
      body: JSON.stringify({ title: '剪藏测试文', site: 'linux.do', url: 'https://linux.do/t/1', markdown: '干净的正文', page: pg.page.id, tags: '前端, 工具' }),
    })).json();
    assert.equal(cl.ok, true);
    assert.equal(cl.page, '技术收藏');

    const note = await (await fetch(baseUrl + '/api/notes/' + encodeURIComponent(cl.id), { headers: { 'X-Baibao-Key': key } })).json();
    assert.ok(note.tags.includes('剪藏'));
    assert.ok(note.tags.includes('前端'));
    assert.ok(note.tags.includes('工具'));
  });

  it('returns 400 on malformed percent-encoded URL instead of 500', async () => {
    const r = await fetch(baseUrl + '/%E0%A4%A');
    assert.equal(r.status, 400);
  });
});
