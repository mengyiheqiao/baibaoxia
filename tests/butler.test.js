'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const butlerLib = require('../lib/butler.js');
const { removeTree } = require('../lib/fsx.js');

const temps = [];
after(() => { for (const d of temps) try { removeTree(d); } catch {} });

describe('lib/butler.js', () => {
  it('extractJsonObject handles prose braces and fenced blocks', () => {
    const prose = '说明里提到 {foo: bar} 这些占位符。\n{"answer":"好了","mood":"开心","actions":[]}';
    assert.deepEqual(butlerLib.extractJsonObject(prose), { answer: '好了', mood: '开心', actions: [] });
    const fenced = '好的：\n```json\n{"tool":"pages","args":{},"say":"看看活页"}\n```';
    assert.deepEqual(butlerLib.extractJsonObject(fenced), { tool: 'pages', args: {}, say: '看看活页' });
  });

  it('run() returns create_note, put_in_page, and launch as pending without executing side effects', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbx-butler-'));
    temps.push(dir);
    fs.writeFileSync(path.join(dir, '已有说明.md'), '# 已有说明\nhi');
    let created = 0, moved = 0;
    const b = butlerLib.createButler({
      async aiChat() {
        return {
          text: JSON.stringify({
            answer: '可以帮你做这些事',
            mood: '开心',
            actions: [
              { type: 'launch', tool: '示例工具' },
              { type: 'create_note', title: '测试', text: '# 测试\n内容', page: '学习' },
              { type: 'put_in_page', page: '学习', refs: [1], titles: ['已有说明'] },
            ],
          }),
        };
      },
      listNotes: () => [{ id: '已有说明', title: '已有说明', tags: [], text: 'hi', updated: Date.now() }],
      listFiles: () => [],
      readIndex: () => null,
      retrieve: () => [],
      binderView: () => ({ pages: [{ id: 'p1', name: '学习', count: 0 }], items: {} }),
      statsReport: () => ({ memory: { notes: 1, files: 0, month: 0, stale: [], topNotes: [], topFiles: [], books: [], misses: [] } }),
      readTools: () => ({ tools: [{ id: '示例工具', name: '示例工具', desc: '', private: false }] }),
      createNote: () => { created++; return { ok: true, id: '测试' }; },
      putInPage: () => { moved++; return { ok: true }; },
    });
    const res = await b.run({
      question: '帮我整理',
      history: [],
      free: false,
      space: 'main',
      d: { root: dir, files: dir },
      persona: butlerLib.DEFAULT_PERSONA.main,
      privateBlind: false,
    });
    assert.equal(created, 0);
    assert.equal(moved, 0);
    assert.equal(res.actions.length, 3);
    assert.ok(res.actions.every(a => a.pending === true));
  });

  it('privateBlind blocks tools and actions', async () => {
    const b = butlerLib.createButler({
      async aiChat() {
        return { text: JSON.stringify({ answer: '看不到资料', mood: '说话', actions: [{ type: 'create_note', title: 'x', text: 'y' }] }) };
      },
      listNotes: () => { throw new Error('should not read notes'); },
      listFiles: () => { throw new Error('should not read files'); },
      readIndex: () => null,
      retrieve: () => [],
      binderView: () => ({ pages: [], items: {} }),
      statsReport: () => ({}),
      readTools: () => { throw new Error('should not read tools'); },
      createNote: () => { throw new Error('should not create note'); },
      putInPage: () => { throw new Error('should not put in page'); },
    });
    const res = await b.run({
      question: '秘密是什么',
      history: [],
      free: false,
      space: 'private',
      d: { root: '.', files: '.' },
      persona: butlerLib.DEFAULT_PERSONA.private,
      privateBlind: true,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, []);
  });

  it('supports pocket and annots read-only tools with citations', async () => {
    let step = 0;
    const b = butlerLib.createButler({
      async aiChat(msgs) {
        step++;
        if (step === 1) return { text: JSON.stringify({ tool: 'pocket', args: { keyword: '合同' }, say: '查口袋' }) };
        if (step === 2) return { text: JSON.stringify({ tool: 'annots', args: { keyword: '重点' }, say: '查批注' }) };
        const toolMsg = msgs[msgs.length - 1].content;
        assert.ok(toolMsg.includes('重点结论'));
        return { text: JSON.stringify({ answer: '找到了批注 [1]。', mood: '找到了', actions: [] }) };
      },
      listNotes: () => [],
      listFiles: () => [],
      readIndex: () => null,
      retrieve: () => [],
      binderView: () => ({ pages: [], items: {} }),
      statsReport: () => ({ memory: { notes: 0, files: 0, month: 0, stale: [], topNotes: [], topFiles: [], books: [], misses: [] } }),
      readTools: () => ({ tools: [] }),
      createNote: () => ({ ok: true }),
      putInPage: () => ({ ok: true }),
      listPocket: () => [{ name: '合作合同.pdf', size: 1024, mtime: Date.now(), sync: 'synced' }, { name: '无关.txt', size: 10, mtime: Date.now(), sync: 'synced' }],
      allAnnots: () => [{ file: '规范.pdf', page: 3, text: '划线的句子', note: '重点结论', updated: Date.now() }],
    });
    const res = await b.run({
      question: '口袋和批注里有什么',
      history: [],
      free: false,
      space: 'main',
      d: { root: '.', files: '.' },
      persona: butlerLib.DEFAULT_PERSONA.main,
      privateBlind: false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.steps.length, 2);
    assert.equal(res.sources.length, 1);
    assert.equal(res.sources[0].name, '规范.pdf');
    assert.equal(res.sources[0].page, 3);
  });
});
