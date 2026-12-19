'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const md = require('../public/markdown.js');

describe('public/markdown.js', () => {
  it('safeUrl blocks dangerous schemes and protocol-relative URLs', () => {
    assert.equal(md.safeUrl('javascript:alert(1)'), '#');
    assert.equal(md.safeUrl('\u0001javascript:alert(1)'), '#');
    assert.equal(md.safeUrl('java\tscript:alert(1)'), '#');
    assert.equal(md.safeUrl('data:text/html,<script>alert(1)</script>'), '#');
    assert.equal(md.safeUrl('//evil.example/x.js'), '#');
    assert.equal(md.safeUrl('vbscript:msgbox(1)'), '#');
  });

  it('safeUrl allows safe absolute and relative URLs', () => {
    assert.equal(md.safeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    assert.equal(md.safeUrl('http://127.0.0.1:3456/x'), 'http://127.0.0.1:3456/x');
    assert.equal(md.safeUrl('mailto:test@example.com'), 'mailto:test@example.com');
    assert.equal(md.safeUrl('/记忆区/资料/a.pdf'), '/记忆区/资料/a.pdf');
    assert.equal(md.safeUrl('./img/pic.png'), './img/pic.png');
    assert.equal(md.safeUrl('../docs/a.md'), '../docs/a.md');
    assert.equal(md.safeUrl('#section-1'), '#section-1');
    assert.equal(md.safeUrl('notes/test.md'), 'notes/test.md');
  });

  it('inline handles control-char placeholders, formatting inside links, and nested images', () => {
    const out1 = md.inline('raw \u0000999\u0000 token');
    assert.ok(!out1.includes('undefined'));
    const out2 = md.inline('[**bold** *em*](https://example.com/a*b*c?x=1~2~)');
    assert.ok(out2.includes('href="https://example.com/a*b*c?x=1~2~"'));
    assert.ok(out2.includes('<strong>bold</strong>'));
    assert.ok(out2.includes('<em>em</em>'));
    const out3 = md.inline('[![pic](https://example.com/a.png)](https://example.com/b)');
    assert.ok(out3.includes('<a href="https://example.com/b" target="_blank" rel="noopener"><img src="https://example.com/a.png" alt="pic" loading="lazy"></a>'));
    const out4 = md.inline('`a**b**c` https://example.com/x');
    assert.ok(out4.includes('<code>a**b**c</code>'));
    assert.ok(out4.includes('<a href="https://example.com/x" target="_blank" rel="noopener">https://example.com/x</a>'));
    const out5 = md.inline('[bad](\u0001javascript:alert(1))');
    assert.ok(out5.includes('href="#"'));
  });

  it('renders wikilinks and interactive task checkboxes, and toggles/extracts tasks ignoring fenced code', () => {
    const wl = md.inline('看看 [[项目规划]] 和 [[项目规划|规划文档]]');
    assert.ok(wl.includes('class="wikilink"'));
    assert.ok(wl.includes('data-wikilink="项目规划"'));
    assert.ok(wl.includes('>规划文档</a>'));

    const doc = [
      '# 清单',
      '- [ ] 第一个任务',
      '```md',
      '- [ ] 代码里的假任务',
      '```',
      '> - [x] 引用里的任务',
      '  - [ ] 嵌套任务',
    ].join('\n');
    const html = md.render(doc);
    assert.ok(html.includes('data-task-idx="0"'));
    assert.ok(html.includes('data-task-idx="1"'));
    assert.ok(html.includes('data-task-idx="2"'));
    assert.ok(!html.includes('data-task-idx="3"'));

    const tasks = md.extractTasks(doc);
    assert.deepEqual(tasks.map(t => ({ idx: t.idx, done: t.done, text: t.text })), [
      { idx: 0, done: false, text: '第一个任务' },
      { idx: 1, done: true, text: '引用里的任务' },
      { idx: 2, done: false, text: '嵌套任务' },
    ]);

    const t1 = md.toggleTask(doc, 0);
    assert.equal(t1.ok, true);
    assert.equal(t1.done, true);
    assert.ok(t1.text.includes('- [x] 第一个任务'));
    assert.ok(t1.text.includes('- [ ] 代码里的假任务'));
  });
});
