'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baibaoxiaExtract } = require('../浏览器插件/clip.js');

// 轻量级 mock DOM：仅支持 clip.js 用到的节点属性、选择器与 cloneNode
function el(tag, attrs = {}, children = [], extra = {}) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    childNodes: [],
    parentElement: null,
    hidden: Object.prototype.hasOwnProperty.call(attrs, 'hidden'),
    naturalWidth: extra.naturalWidth || 0,
    naturalHeight: extra.naturalHeight || 0,
    _rect: extra.rect || null,
    _style: extra.style || { display: 'block', visibility: 'visible', opacity: '1' },
    get children() { return this.childNodes.filter(c => c.nodeType === 1); },
    get textContent() { return this.childNodes.map(c => c.textContent).join(''); },
    get innerText() { return this.textContent; },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'hidden') this.hidden = true; },
    removeChild(c) { const i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); },
    replaceChild(n, o) { const i = this.childNodes.indexOf(o); if (i >= 0) { this.childNodes[i] = n; n.parentElement = this; } },
    appendChild(c) { c.parentElement = this; this.childNodes.push(c); return c; },
    remove() { if (this.parentElement) this.parentElement.removeChild(this); },
    getBoundingClientRect() { return this._rect || { width: 0, height: 0, top: 0, bottom: 0 }; },
    matches(sel) {
      return sel.split(',').some(part => matchesSingle(this, part.trim()));
    },
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const visit = n => {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          if (c.matches(sel)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    cloneNode(deep) {
      const c = el(this.tagName, { ...this.attrs }, [], {
        naturalWidth: this.naturalWidth,
        naturalHeight: this.naturalHeight,
        rect: this._rect,
        style: this._style,
      });
      c.hidden = this.hidden;
      if (deep) {
        for (const k of this.childNodes) c.appendChild(k.cloneNode(true));
      }
      return c;
    },
  };
  for (const ch of children) {
    const child = typeof ch === 'string' ? txt(ch) : ch;
    node.appendChild(child);
  }
  return node;
}

function txt(val) {
  return {
    nodeType: 3,
    nodeValue: val,
    textContent: val,
    parentElement: null,
    cloneNode() { return txt(this.nodeValue); },
  };
}

function matchesSingle(node, sel) {
  if (!sel) return false;
  if (sel.includes(' ')) {
    const parts = sel.split(/\s+/);
    if (!matchesAtom(node, parts[parts.length - 1])) return false;
    let cur = node.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && cur.nodeType === 1 && !matchesAtom(cur, parts[i])) cur = cur.parentElement;
      if (!cur || cur.nodeType !== 1) return false;
      cur = cur.parentElement;
    }
    return true;
  }
  return matchesAtom(node, sel);
}

function matchesAtom(node, atom) {
  const mTag = /^[a-z0-9]+/i.exec(atom);
  if (mTag && node.tagName.toLowerCase() !== mTag[0].toLowerCase()) return false;
  for (const [, id] of atom.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    if (node.getAttribute('id') !== id) return false;
  }
  for (const [, cls] of atom.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    const classes = String(node.getAttribute('class') || '').split(/\s+/);
    if (!classes.includes(cls)) return false;
  }
  for (const [, k, op, v, flag] of atom.matchAll(/\[([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]*)"(?:\s*(i))?)?\]/g)) {
    const av = node.getAttribute(k);
    if (av === null) return false;
    if (op === '=') {
      if (flag ? av.toLowerCase() !== v.toLowerCase() : av !== v) return false;
    } else if (op === '*=') {
      if (flag ? !av.toLowerCase().includes(v.toLowerCase()) : !av.includes(v)) return false;
    }
  }
  return true;
}

function withDom(url, body, fn) {
  const u = new URL(url);
  const prevLoc = global.location;
  const prevDoc = global.document;
  const prevWin = global.window;
  global.location = { href: u.href, hostname: u.hostname, pathname: u.pathname };
  global.window = {
    getSelection: () => null,
    getComputedStyle: node => node._style || { display: 'block', visibility: 'visible', opacity: '1' },
  };
  global.document = {
    body,
    documentElement: el('html', {}, [body]),
    title: 'fallback',
    createElement: tag => el(tag),
    createTextNode: v => txt(v),
    querySelector: sel => body.querySelector(sel),
    querySelectorAll: sel => body.querySelectorAll(sel),
  };
  try { return fn(); } finally {
    global.location = prevLoc;
    global.document = prevDoc;
    global.window = prevWin;
  }
}

describe('浏览器插件/clip.js', () => {
  it('Linux.do: extracts only OP #post_1 .cooked, drops .meta/avatars/emojis/replies, unwraps lightbox', () => {
    const body = el('body', {}, [
      el('h1', { class: 'fancy-title' }, ['如何在 Linux.do 分享经验 - 搞七捻三 - LINUX DO']),
      el('div', { id: 'post_1' }, [
        el('div', { class: 'cooked' }, [
          el('p', {}, ['这是主楼正文第一段，内容非常完整而且干净，应该被完整保存下来。']),
          el('img', { class: 'emoji', src: 'https://linux.do/images/emoji/smile.png', width: '20', height: '20', alt: ':smile:' }, [], { rect: { width: 20, height: 20 } }),
          el('img', { src: 'https://linux.do/user_avatar/alice/48.png', width: '48', height: '48', alt: 'alice' }, [], { rect: { width: 48, height: 48 } }),
          el('div', { class: 'lightbox-wrapper' }, [
            el('a', { class: 'lightbox', href: 'https://linux.do/uploads/real.png' }, [
              el('img', { src: 'https://linux.do/uploads/real.png', alt: '截图' }, [], { rect: { width: 640, height: 360 } }),
            ]),
            el('div', { class: 'meta' }, ['real.png 1280x720 120 KB']),
          ]),
          el('div', { class: 'hidden-tip' }, ['这是隐藏水印文字'], { style: { display: 'none' } }),
        ]),
      ]),
      el('div', { id: 'post_2' }, [
        el('div', { class: 'cooked' }, ['这是二楼回复内容，绝对不应该被收录进去。']),
      ]),
      el('div', { class: 'suggested-topics' }, ['推荐帖子列表']),
    ]);
    const res = withDom('https://linux.do/t/topic/12345', body, () => baibaoxiaExtract(false));
    assert.equal(res.title, '如何在 Linux.do 分享经验');
    assert.ok(res.markdown.includes('主楼正文第一段'));
    assert.ok(res.markdown.includes('![截图](https://linux.do/uploads/real.png)'));
    assert.ok(!res.markdown.includes('[![截图]'), 'should unwrap lightbox anchor around image');
    assert.ok(!res.markdown.includes('1280x720'));
    assert.ok(!res.markdown.includes('smile.png'));
    assert.ok(!res.markdown.includes('user_avatar'));
    assert.ok(!res.markdown.includes('隐藏水印文字'));
    assert.ok(!res.markdown.includes('二楼回复内容'));
    assert.ok(!res.markdown.includes('推荐帖子列表'));
  });

  it('Zhihu Zhuanlan: drops PascalCase junk containers and preserves data-tex formulas', () => {
    const body = el('body', {}, [
      el('h1', { class: 'Post-Title' }, ['深入理解加密同步 - 知乎']),
      el('div', { class: 'Post-RichText' }, [
        el('p', {}, ['专栏核心段落：AES-GCM 可以同时提供机密性与完整性校验。']),
        el('p', {}, ['公式示例：', el('span', { class: 'ztext-math', 'data-tex': 'E = mc^2' }, [el('svg', {}, ['fallback'])]), ' 完毕。']),
        el('div', { class: 'MCNLinkCard' }, ['广告卡片']),
        el('div', { class: 'AuthorInfo' }, ['作者关注按钮']),
        el('div', { class: 'Comments-container' }, ['知乎评论区噪音']),
        el('div', { class: 'Recommendations-Main' }, ['相关推荐文章']),
        el('img', { src: 'https://pic1.zhimg.com/v2-real.jpg', 'data-original': 'https://pic1.zhimg.com/v2-orig.jpg', alt: '原理图' }, [], { rect: { width: 800, height: 400 } }),
      ]),
    ]);
    const res = withDom('https://zhuanlan.zhihu.com/p/123456', body, () => baibaoxiaExtract(false));
    assert.equal(res.title, '深入理解加密同步');
    assert.ok(res.markdown.includes('专栏核心段落'));
    assert.ok(res.markdown.includes('$E = mc^2$'));
    assert.ok(res.markdown.includes('![原理图](https://pic1.zhimg.com/v2-orig.jpg)'));
    assert.ok(!res.markdown.includes('广告卡片'));
    assert.ok(!res.markdown.includes('作者关注按钮'));
    assert.ok(!res.markdown.includes('知乎评论区噪音'));
    assert.ok(!res.markdown.includes('相关推荐文章'));
  });

  it('Zhihu Question: picks top visible answer content and strips actions', () => {
    const body = el('body', {}, [
      el('h1', { class: 'QuestionHeader-title' }, ['本地优先笔记有哪些好处？ - 知乎']),
      el('div', { class: 'AnswerItem' }, [
        el('div', { class: 'RichContent-inner' }, [
          el('p', {}, ['第一个回答：数据完全掌握在自己手里，离线可用且不易丢失。']),
          el('div', { class: 'RichContent-actions' }, ['赞同 123 评论 45']),
        ], { rect: { top: 10, bottom: 300, width: 700, height: 290 } }),
      ]),
      el('div', { class: 'Question-sideColumn' }, ['右侧广告与相关问题']),
    ]);
    const res = withDom('https://www.zhihu.com/question/99999', body, () => baibaoxiaExtract(false));
    assert.equal(res.title, '本地优先笔记有哪些好处？');
    assert.ok(res.markdown.includes('第一个回答'));
    assert.ok(!res.markdown.includes('赞同 123'));
    assert.ok(!res.markdown.includes('右侧广告'));
  });

  it('generic heuristic avoids expanding into sibling comment containers inside main', () => {
    const body = el('body', {}, [
      el('main', {}, [
        el('div', { class: 'post-body' }, [
          el('p', {}, ['这是一篇普通技术博客的正文内容，段落长度超过二十个字以保证启发式算法选中它。']),
          el('p', {}, ['第二段同样是干净的正文，说明如何避免把评论区和侧栏混进剪藏结果里。']),
        ]),
        el('div', { class: 'CommentList' }, [
          el('p', {}, ['这里是评论区的长文本，因为类名是大写开头的 CommentList，以前可能会漏网。']),
        ]),
      ]),
    ]);
    const res = withDom('https://example.org/blog/post', body, () => baibaoxiaExtract(false));
    assert.ok(res.markdown.includes('普通技术博客的正文内容'));
    assert.ok(!res.markdown.includes('评论区的长文本'));
  });
});
