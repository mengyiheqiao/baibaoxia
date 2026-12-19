// 百宝匣剪藏：从网页里找出正文，转成 Markdown。
// 这个文件会被注入到当前网页里运行，只读取页面内容，不修改页面。
/* eslint-disable no-unused-vars */
function baibaoxiaExtract(selectionOnly) {
  const abs = u => { try { return new URL(u, location.href).href; } catch { return ''; } };
  const host = String(location.hostname || '').toLowerCase();
  const pathname = String(location.pathname || '');

  const NOISE_TOKEN_RE = /(?:^|[^a-z])(comment|comments|share|recommend|recommendations|related|advert|advertisement|sidebar|sidecolumn|toolbar|breadcrumb|authorinfo|contentitem-actions|contentitem-meta|richcontent-actions|reward|mcnlinkcard|linkcard|topic-map|suggested-topics|post-menu|post-controls|signup-cta|small-action|onebox-metadata|lightbox-meta|cornerbuttons|adblockbanner|moreanswers|relatedcommodities|post-topicsandreviewer|ztext-empty-paragraph|hljs-ln-numbers|code-line-number)(?:$|[^a-z])/i;
  const NOISE_IMG_RE = /(?:^|[^a-z])(avatar|emoji|emoticon|smiley|badge|favicon|user-avatar|site-icon|sticker)(?:$|[^a-z])|\/user_avatar\/|\/images\/emoji\/|\/letter_avatar_proxy\//i;

  const DROP_TAG_SET = new Set(['script', 'style', 'noscript', 'iframe', 'template', 'form', 'button', 'input', 'select', 'textarea', 'nav', 'aside', 'footer', 'svg', 'canvas', 'video', 'audio']);

  const extraDropStr = {
    discourse: '.lightbox-wrapper .meta, .meta, .cooked-selection-barrier, .post-menu-area, .post-controls, .topic-map, .suggested-topics, .timeline-container, .signup-cta, .small-action, .onebox-metadata, .onebox .site-icon, .onebox-avatar, .quote .title img, img.avatar, img.emoji',
    zhihu: '.RichText-LinkCardContainer, .MCNLinkCard, .LinkCard, .Reward, .Post-topicsAndReviewer, .ContentItem-time, .ContentItem-actions, .ContentItem-meta, .Comments-container, .Recommendations-Main, .AuthorInfo, .ztext-empty-paragraph, .Question-sideColumn, .RelatedCommodities, .MoreAnswers, .AdblockBanner, .CornerButtons, .RichContent-actions, .VoteButton',
  };

  function safeQsa(root, sel) {
    if (!root || !sel || !root.querySelectorAll) return [];
    try { return [...root.querySelectorAll(sel)]; } catch { return []; }
  }
  function safeQs(root, sel) {
    if (!root || !sel || !root.querySelector) return null;
    try { return root.querySelector(sel); } catch { return null; }
  }
  function matchesSafe(el, sel) {
    if (!el || el.nodeType !== 1 || !el.matches || !sel) return false;
    try { return el.matches(sel); } catch { return false; }
  }

  function stripTitle(raw, patterns) {
    let t = String(raw || '').replace(/\s+/g, ' ').trim();
    for (const re of patterns || []) t = t.replace(re, '').trim();
    return t.slice(0, 80);
  }

  function inNoiseContainer(el) {
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      const tag = cur.tagName.toLowerCase();
      if (tag === 'nav' || tag === 'aside' || tag === 'footer') return true;
      const cls = String(cur.getAttribute && cur.getAttribute('class') || '');
      const id = String(cur.getAttribute && cur.getAttribute('id') || '');
      if (NOISE_TOKEN_RE.test(cls) || NOISE_TOKEN_RE.test(id)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  // ---- 站点专属规则：精准拿到正文容器与标题
  function pickSiteRoot() {
    // Linux.do / Discourse
    const isDiscourse = host === 'linux.do'
      || !!safeQs(document, 'meta[name="generator"][content*="Discourse" i]')
      || !!safeQs(document, '#post_1 .cooked');
    if (isDiscourse) {
      let root = null;
      const m = /\/t\/[^/]+\/\d+\/(\d+)/.exec(pathname);
      if (m && Number(m[1]) > 1) root = safeQs(document, `#post_${m[1]} .cooked`);
      if (!root) root = safeQs(document, '#post_1 .cooked')
        || safeQs(document, '.topic-post article[data-post-number="1"] .cooked')
        || safeQs(document, '.topic-post .cooked');
      if (root) {
        const titleEl = safeQs(document, '.fancy-title') || safeQs(document, 'h1');
        return {
          root,
          extraDrop: extraDropStr.discourse,
          titleRaw: (titleEl && (titleEl.innerText || titleEl.textContent)) || '',
          titlePatterns: [/\s*[-–—|]\s*[^-–—|]+\s*[-–—|]\s*LINUX\s*DO\s*$/i, /\s*[-–—|]\s*LINUX\s*DO\s*$/i],
        };
      }
    }

    // 知乎专栏
    if (host === 'zhuanlan.zhihu.com') {
      const root = safeQs(document, '.Post-RichText') || safeQs(document, '.Post-RichTextContainer .RichText');
      if (root) {
        const titleEl = safeQs(document, 'h1.Post-Title') || safeQs(document, 'h1');
        return {
          root,
          extraDrop: extraDropStr.zhihu,
          titleRaw: (titleEl && (titleEl.innerText || titleEl.textContent)) || '',
          titlePatterns: [/\s*[-–—]\s*知乎\s*$/],
        };
      }
    }

    // 知乎问答
    if ((host === 'www.zhihu.com' || host === 'zhihu.com') && /\/question\//.test(pathname)) {
      let root = null;
      if (/\/question\/\d+\/answer\/\d+/.test(pathname)) {
        root = safeQs(document, '.QuestionAnswer-content .RichContent-inner') || safeQs(document, '.AnswerItem .RichContent-inner');
      } else {
        const answers = safeQsa(document, '.AnswerItem .RichContent-inner');
        if (answers.length) {
          let best = answers[0], bestDist = Infinity;
          for (const a of answers) {
            if (!a.getBoundingClientRect) continue;
            const r = a.getBoundingClientRect();
            if (r.bottom > 80 && Math.abs(r.top) < bestDist) {
              bestDist = Math.abs(r.top);
              best = a;
            }
          }
          root = best;
        }
        if (!root) root = safeQs(document, '.QuestionRichText');
      }
      if (root) {
        const titleEl = safeQs(document, 'h1.QuestionHeader-title') || safeQs(document, 'h1');
        return {
          root,
          extraDrop: extraDropStr.zhihu,
          titleRaw: (titleEl && (titleEl.innerText || titleEl.textContent)) || '',
          titlePatterns: [/\s*[-–—]\s*知乎\s*$/],
        };
      }
    }

    // 常见中文 / 开发文章站点
    const simpleSites = [
      { match: () => host === 'mp.weixin.qq.com', root: '#js_content', title: '#activity-name' },
      { match: () => host === 'juejin.cn' || host.endsWith('.juejin.cn'), root: '.markdown-body, #article-root', title: 'h1.article-title' },
      { match: () => host === 'blog.csdn.net', root: '#content_views', title: '#articleContentId' },
      { match: () => host === 'cnblogs.com' || host.endsWith('.cnblogs.com'), root: '#cnblogs_post_body', title: '#cb_post_title_url' },
      { match: () => host === 'sspai.com', root: '.article-body .content', title: 'h1' },
      { match: () => host === 'github.com', root: 'article.markdown-body', title: 'h1' },
    ];
    for (const s of simpleSites) {
      if (!s.match()) continue;
      const root = safeQs(document, s.root);
      if (!root) continue;
      const titleEl = safeQs(document, s.title);
      return {
        root,
        extraDrop: '',
        titleRaw: (titleEl && (titleEl.innerText || titleEl.textContent)) || '',
        titlePatterns: [],
      };
    }
    return null;
  }

  // ---- 找正文所在的元素：哪里的段落文字最多就是哪里
  function findMain() {
    const scores = new Map();
    const add = (el, n) => { if (el && el !== document.body && el !== document.documentElement && !inNoiseContainer(el)) scores.set(el, (scores.get(el) || 0) + n); };
    for (const p of safeQsa(document, 'p, pre, li, h2, h3, blockquote, td')) {
      if (inNoiseContainer(p)) continue;
      const len = (p.innerText || p.textContent || '').trim().length;
      if (len < 20) continue;
      add(p.parentElement, len);
      if (p.parentElement) add(p.parentElement.parentElement, len / 2);
    }
    let best = null, bestScore = 0;
    for (const [el, sc] of scores) {
      const text = (el.innerText || el.textContent || '').length || 1;
      const linkText = safeQsa(el, 'a').reduce((n, a) => n + (a.innerText || a.textContent || '').length, 0);
      const s = sc * (1 - Math.min(0.9, linkText / text));
      if (s > bestScore) { best = el; bestScore = s; }
    }
    if (!best) return safeQs(document, 'article, main, [role=main]') || document.body;
    const art = best.closest ? best.closest('article') : null;
    if (art && art !== best && !inNoiseContainer(art)) {
      const artText = (art.innerText || art.textContent || '').length || 1;
      const bestText = (best.innerText || best.textContent || '').length || 1;
      const artLinks = safeQsa(art, 'a').reduce((n, a) => n + (a.innerText || a.textContent || '').length, 0);
      if (artText < bestText * 1.5 && artLinks / artText < 0.35) return art;
    }
    return best;
  }

  function pickSrcset(ss) {
    if (!ss) return '';
    const parts = String(ss).split(',').map(x => x.trim()).filter(Boolean);
    let bestUrl = '', bestScore = -1;
    for (const part of parts) {
      const tok = part.split(/\s+/);
      const u = tok[0];
      if (!u || /^data:/i.test(u)) continue;
      let sc = 1;
      const desc = tok[1] || '';
      const mw = /^(\d+(?:\.\d+)?)w$/i.exec(desc);
      const mx = /^(\d+(?:\.\d+)?)x$/i.exec(desc);
      if (mw) sc = Number(mw[1]);
      else if (mx) sc = Number(mx[1]) * 1000;
      if (sc >= bestScore) { bestScore = sc; bestUrl = u; }
    }
    return bestUrl ? abs(bestUrl) : '';
  }

  function imgSrc(img) {
    const attrs = ['data-original', 'data-actualsrc', 'data-src', 'data-lazy-src'];
    for (const a of attrs) {
      const v = img.getAttribute && img.getAttribute(a);
      if (v && !/^data:/i.test(v)) return abs(v);
    }
    const ss = pickSrcset((img.getAttribute && img.getAttribute('srcset')) || (img.getAttribute && img.getAttribute('data-srcset')) || '');
    if (ss) return ss;
    const src = (img.getAttribute && img.getAttribute('src')) || '';
    if (src && !/^data:image\/svg\+xml/i.test(src) && !/^data:/i.test(src)) return abs(src);
    return '';
  }

  function isNoiseImg(liveImg, src) {
    if (!src) return true;
    const cls = String(liveImg.getAttribute && liveImg.getAttribute('class') || '');
    const alt = String(liveImg.getAttribute && liveImg.getAttribute('alt') || '');
    if (NOISE_IMG_RE.test(cls) || NOISE_IMG_RE.test(alt) || NOISE_IMG_RE.test(src)) return true;
    // 优先读活 DOM 渲染尺寸，避免克隆离屏后 naturalWidth === 0 误放行小头像/图标
    let w = 0, h = 0;
    if (liveImg.getBoundingClientRect) {
      const rect = liveImg.getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) { w = rect.width; h = rect.height; }
    }
    if (!w && !h && (liveImg.naturalWidth > 0 || liveImg.naturalHeight > 0)) {
      w = liveImg.naturalWidth || 0;
      h = liveImg.naturalHeight || 0;
    }
    if (!w && !h && liveImg.getAttribute) {
      const aw = Number(liveImg.getAttribute('width')) || 0;
      const ah = Number(liveImg.getAttribute('height')) || 0;
      if (aw > 0 || ah > 0) { w = aw; h = ah; }
    }
    const hasW = w > 0, hasH = h > 0;
    if ((hasW && w < 36) || (hasH && h < 36)) {
      if (!(hasW && hasH && w * h >= 2400)) return true;
    }
    return false;
  }

  function isHiddenLive(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden || el.getAttribute('hidden') !== null) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      try {
        const cs = window.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) return true;
      } catch {}
    }
    return false;
  }

  function isNoiseElement(el, extraDrop) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (DROP_TAG_SET.has(tag)) return true;
    if (el.getAttribute('aria-hidden') === 'true' || el.hidden || el.getAttribute('hidden') !== null) return true;
    const cls = String(el.getAttribute('class') || '');
    const id = String(el.getAttribute('id') || '');
    if (/(?:^|\s)(ad|ads)(?:\s|$)/i.test(cls)) return true;
    if (NOISE_TOKEN_RE.test(cls) || NOISE_TOKEN_RE.test(id)) return true;
    if (extraDrop && matchesSafe(el, extraDrop)) return true;
    return false;
  }

  // ---- 活 DOM 与克隆节点锁步遍历：不改原网页，同时精准剔除隐藏元素、噪音块、小头像，保留公式
  function cloneAndClean(liveRoot, extraDrop) {
    const cloneRoot = liveRoot.cloneNode(true);
    const walk = (live, clone) => {
      if (!live || !clone) return;
      const liveKids = live.childNodes || [];
      const cloneKids = clone.childNodes || [];
      for (let i = liveKids.length - 1; i >= 0; i--) {
        const lc = liveKids[i];
        const cc = cloneKids[i];
        if (!lc || !cc || lc.nodeType !== 1) continue;

        // 知乎数学公式保留 LaTeX（必须在丢弃 svg 之前处理）
        const tex = lc.getAttribute && lc.getAttribute('data-tex');
        if (tex && (matchesSafe(lc, '.ztext-math') || lc.tagName.toLowerCase() === 'span' || lc.tagName.toLowerCase() === 'div')) {
          const cleanTex = String(tex).trim();
          const disp = lc.tagName.toLowerCase() === 'div' || /display/i.test(String(lc.getAttribute('class') || ''));
          const textNode = document.createTextNode(disp ? `\n\n$$\n${cleanTex}\n$$\n\n` : `$${cleanTex}$`);
          clone.replaceChild(textNode, cc);
          continue;
        }

        if (isHiddenLive(lc) || isNoiseElement(lc, extraDrop)) {
          clone.removeChild(cc);
          continue;
        }

        if (lc.tagName.toLowerCase() === 'img') {
          const src = imgSrc(lc);
          if (isNoiseImg(lc, src)) {
            clone.removeChild(cc);
          } else {
            cc.setAttribute('data-bbx-src', src);
            cc.setAttribute('src', src);
          }
          continue;
        }

        walk(lc, cc);
      }
    };
    walk(liveRoot, cloneRoot);
    return cloneRoot;
  }

  // ---- HTML 转 Markdown
  function inline(node) {
    let out = '';
    for (const c of node.childNodes) out += conv(c, 0, true);
    return out.replace(/[ \t\n]+/g, ' ').trim();
  }

  function table(t) {
    const rows = safeQsa(t, 'tr').map(tr => [...tr.children].map(td => inline(td).replace(/\|/g, '\\|') || ' '));
    if (!rows.length) return '';
    const n = Math.max(...rows.map(r => r.length));
    const line = r => '| ' + Array.from({ length: n }, (_, i) => r[i] || ' ').join(' | ') + ' |';
    return '\n\n' + line(rows[0]) + '\n|' + ' --- |'.repeat(n) + '\n' + rows.slice(1).map(line).join('\n') + '\n\n';
  }

  function isImageOnlyAnchor(a) {
    let hasImg = false;
    for (const c of a.childNodes) {
      if (c.nodeType === 3) {
        if ((c.nodeValue || '').trim()) return false;
      } else if (c.nodeType === 1) {
        const tag = c.tagName.toLowerCase();
        if (tag === 'img' || tag === 'picture') { hasImg = true; }
        else if (tag === 'div' || tag === 'span') {
          if (!isImageOnlyAnchor(c)) return false;
          hasImg = true;
        } else return false;
      }
    }
    return hasImg;
  }

  function conv(node, depth, inInline) {
    if (node.nodeType === 3) return (node.nodeValue || '').replace(/\s+/g, ' ');
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    const kids = () => { let s = ''; for (const c of node.childNodes) s += conv(c, depth, inInline); return s; };
    switch (tag) {
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
        const t = inline(node);
        return t ? `\n\n${'#'.repeat(Math.min(4, Number(tag[1]) + 1))} ${t}\n\n` : '';
      }
      case 'p': case 'section': case 'div': case 'article': case 'main': case 'header': case 'figure': {
        const s = kids();
        return s.trim() ? `\n\n${s.trim()}\n\n` : '';
      }
      case 'figcaption': { const t = inline(node); return t ? `\n\n*${t}*\n\n` : ''; }
      case 'br': return '  \n';
      case 'hr': return '\n\n---\n\n';
      case 'strong': case 'b': { const t = inline(node); return t ? `**${t}**` : ''; }
      case 'em': case 'i': { const t = inline(node); return t ? `*${t}*` : ''; }
      case 'del': case 's': { const t = inline(node); return t ? `~~${t}~~` : ''; }
      case 'code': return (node.closest && node.closest('pre')) ? (node.textContent || '') : '`' + (node.textContent || '').replace(/`/g, '') + '`';
      case 'pre': return '\n\n```\n' + String(node.textContent || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '') + '\n```\n\n';
      case 'a': {
        if (isImageOnlyAnchor(node)) return kids();
        const t = inline(node);
        const href = node.getAttribute('href') || '';
        if (!t) return kids();
        if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return t;
        return `[${t}](${abs(href)})`;
      }
      case 'img': {
        const src = node.getAttribute('data-bbx-src') || imgSrc(node);
        if (!src) return '';
        const alt = String(node.getAttribute('alt') || '').replace(/[\[\]]/g, '').trim();
        return `\n\n![${alt}](${src})\n\n`;
      }
      case 'picture': { const img = safeQs(node, 'img'); return img ? conv(img, depth) : ''; }
      case 'blockquote': {
        const s = kids().trim().split('\n').map(l => '> ' + l).join('\n');
        return `\n\n${s}\n\n`;
      }
      case 'ul': case 'ol': {
        let i = 0, s = '\n';
        for (const li of node.children) {
          if (li.tagName.toLowerCase() !== 'li') continue;
          i++;
          const mark = tag === 'ol' ? `${i}. ` : '- ';
          let body = '';
          for (const c of li.childNodes) {
            const t = c.nodeType === 1 ? c.tagName.toLowerCase() : '';
            body += (t === 'ul' || t === 'ol') ? conv(c, depth + 1) : conv(c, depth + 1, true);
          }
          const lines = body.replace(/\n{3,}/g, '\n\n').trim().split('\n');
          s += '  '.repeat(depth) + mark + (lines[0] || '').trim() + '\n' + lines.slice(1).filter(l => l.trim()).map(l => (/^\s*([-*]|\d+\.)\s/.test(l) ? l : '  '.repeat(depth + 1) + l.trim())).join('\n') + (lines.length > 1 ? '\n' : '');
        }
        return depth ? s : s + '\n';
      }
      case 'table': return table(node);
      default: return kids();
    }
  }

  let root;
  let titleOverride = '';
  let titlePatterns = [];
  const sel = window.getSelection ? window.getSelection() : null;
  if (selectionOnly && sel && sel.rangeCount && sel.toString().trim()) {
    root = document.createElement('div');
    for (let i = 0; i < sel.rangeCount; i++) root.appendChild(sel.getRangeAt(i).cloneContents());
    safeQsa(root, 'script, style, noscript, iframe, template, svg').forEach(el => el.remove());
    safeQsa(root, 'img').forEach(img => { const s = imgSrc(img); if (s) { img.setAttribute('data-bbx-src', s); img.setAttribute('src', s); } });
  } else {
    const site = pickSiteRoot();
    if (site) {
      root = cloneAndClean(site.root, site.extraDrop);
      titleOverride = site.titleRaw || '';
      titlePatterns = site.titlePatterns || [];
    } else {
      root = cloneAndClean(findMain(), '');
    }
  }

  let md = conv(root, 0).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const meta = n => (safeQs(document, `meta[property="${n}"], meta[name="${n}"]`) || {}).content;
  const h1 = safeQs(document, 'h1');
  let title = titleOverride || meta('og:title') || (h1 && (h1.innerText || h1.textContent)) || document.title || host;
  title = stripTitle(title, titlePatterns);
  // 正文开头就是标题时去掉，免得重复
  if (title) md = md.replace(new RegExp('^#+\\s*' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\n+'), '');
  return { title, url: location.href, site: host.replace(/^www\./, ''), markdown: md, chars: md.length };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { baibaoxiaExtract };
}
