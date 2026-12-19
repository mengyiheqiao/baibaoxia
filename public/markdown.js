// 小型 Markdown 渲染器：标题、列表、任务、代码、引用、表格、图片、链接、粗体、斜体
// 先把所有 HTML 转义，再拼出安全的标签。
(function () {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function safeUrl(u) {
    const clean = String(u ?? '').replace(/[\u0000-\u001f\u007f]+/g, '').trim();
    if (!clean || clean.startsWith('//')) return '#';
    if (/^(?:https?:\/\/|mailto:|#)/i.test(clean)) return clean;
    if (/^\/(?!\/)/.test(clean) || /^\.\.?\//.test(clean)) return clean;
    if (!clean.split(/[/?#]/, 1)[0].includes(':')) return clean;
    return '#';
  }

  function fmtStyle(s) {
    return s
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');
  }

  function inline(text) {
    text = String(text ?? '');
    let mk = 'BBXPH';
    while (text.includes(mk)) mk += 'X';
    const codes = [];
    const htmls = [];
    const stash = html => { htmls.push(html); return `${mk}H${htmls.length - 1}${mk}`; };
    let s = text.replace(/`([^`]+)`/g, (_, c) => {
      codes.push(`<code>${esc(c)}</code>`);
      return `${mk}C${codes.length - 1}${mk}`;
    });
    s = esc(s);
    // 此时 s 已经转义过，URL 里不会再有引号或尖括号；先抽出标签占位，避免后续粗体/斜体/裸网址改写属性值
    s = s.replace(/\[\[([^\]|\n]+)(?:\|([^\]|\n]+))?\]\]/g, (_, target, alias) => {
      const t = target.trim();
      if (!t) return _;
      const label = (alias ? alias.trim() : t);
      return stash(`<a class="wikilink" href="#memory/${encodeURIComponent(t)}" data-wikilink="${t}">${label}</a>`);
    });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, u) => stash(`<img src="${safeUrl(u)}" alt="${alt}" loading="lazy">`));
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => {
      const url = safeUrl(u);
      let plain = url;
      try { plain = decodeURI(url); } catch {}
      const ext = /^https?:/i.test(url) || plain.startsWith('/记忆区/资料/');
      return stash(`<a href="${url}"${ext ? ' target="_blank" rel="noopener"' : ''}>${fmtStyle(t)}</a>`);
    });
    s = s.replace(/(^|[^\w/])(https?:\/\/[^\s<，。；！？、）】」]+)/g, (_, pre, u) => {
      const tail = /[.,;:!?)]+$/.exec(u);
      const url = tail ? u.slice(0, -tail[0].length) : u;
      return `${pre}${stash(`<a href="${url}" target="_blank" rel="noopener">${url}</a>`)}${tail ? tail[0] : ''}`;
    });
    s = fmtStyle(s);
    const hRe = new RegExp(`${mk}H(\\d+)${mk}`, 'g');
    const cRe = new RegExp(`${mk}C(\\d+)${mk}`, 'g');
    // 两遍还原，支持 [![alt](img)](url) 这类嵌套标签
    s = s.replace(hRe, (_, i) => htmls[Number(i)] ?? '');
    s = s.replace(hRe, (_, i) => htmls[Number(i)] ?? '');
    s = s.replace(cRe, (_, i) => codes[Number(i)] ?? '');
    return s;
  }

  function table(rows) {
    const cells = r => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
    const head = cells(rows[0]);
    const body = rows.slice(2).map(cells);
    return '<div class="table-wrap"><table><thead><tr>' + head.map(c => `<th>${inline(c)}</th>`).join('') +
      '</tr></thead><tbody>' + body.map(r => '<tr>' + r.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }

  // 列表，支持缩进的多层列表（缩进 2 个空格以上就算下一层）
  const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+/;
  const indentOf = l => l.replace(/\t/g, '    ').match(/^\s*/)[0].length;

  function itemHtml(text, children, state) {
    const task = /^\[( |x|X)\]\s+/.exec(text);
    if (task) {
      const done = task[1] !== ' ';
      const idx = state.taskIdx++;
      return `<li class="task"><button type="button" class="box${done ? ' done' : ''}" data-task-idx="${idx}" role="checkbox" aria-checked="${done}" aria-label="${done ? '已完成' : '未完成'}"></button><span>${inline(text.slice(task[0].length))}${children}</span></li>`;
    }
    return `<li>${inline(text)}${children}</li>`;
  }

  function parseList(lines, i, state) {
    const first = lines[i];
    const base = indentOf(first);
    const ordered = /^\s*\d/.test(first);
    const startNum = ordered ? parseInt(first, 10) : 1;
    const items = [];
    let cur = null;
    while (i < lines.length) {
      const l = lines[i];
      if (/^\s*$/.test(l)) {
        // 空行后面如果还是这个列表（或更深的缩进），就接着读
        let j = i + 1;
        while (j < lines.length && /^\s*$/.test(lines[j])) j++;
        if (j < lines.length && indentOf(lines[j]) >= base && (LIST_RE.test(lines[j]) ? true : indentOf(lines[j]) > base)) { i = j; continue; }
        break;
      }
      const ind = indentOf(l);
      const m = LIST_RE.exec(l);
      if (m && ind === base) {
        if (/^\d/.test(m[2]) !== ordered) break;
        cur = { text: l.slice(m[0].length), children: '' };
        items.push(cur);
        i++;
      } else if (m && ind > base && cur) {
        const sub = parseList(lines, i, state);
        cur.children += sub.html;
        i = sub.next;
      } else if (!m && ind > base && cur) {
        cur.text += ' ' + l.trim();
        i++;
      } else break;
    }
    const lis = items.map(it => itemHtml(it.text, it.children, state)).join('');
    return {
      html: ordered ? `<ol${startNum > 1 ? ` start="${startNum}"` : ''}>${lis}</ol>` : `<ul>${lis}</ul>`,
      next: i,
    };
  }

  function render(src, state = { taskIdx: 0 }) {
    const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (/^\s*$/.test(line)) { i++; continue; }

      if ((m = /^```\s*(\S*)/.exec(line))) {
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++;
        out.push(`<div class="code"><button class="copy" type="button">复制</button><pre><code>${esc(buf.join('\n'))}</code></pre></div>`);
        continue;
      }
      if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) {
        const lv = m[1].length;
        out.push(`<h${lv}>${inline(m[2])}</h${lv}>`);
        i++;
        continue;
      }
      if (/^(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
      if (/^>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^>/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
        out.push(`<blockquote>${render(buf.join('\n'), state)}</blockquote>`);
        continue;
      }
      if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        const buf = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) buf.push(lines[i++]);
        out.push(table(buf));
        continue;
      }
      if (LIST_RE.test(line)) {
        const r = parseList(lines, i, state);
        out.push(r.html);
        i = r.next;
        continue;
      }
      const buf = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,4}\s|```|>|\s*([-*+]|\d+[.)])\s+|\s*\|)/.test(lines[i])) buf.push(lines[i++]);
      if (!buf.length) { buf.push(lines[i++]); }
      out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
    }
    return out.join('\n');
  }

  const TASK_LINE_RE = /^((?:\s*>\s?)*\s*[-*+]\s+)\[( |x|X)\](\s+)(.*)$/;

  function extractTasks(md) {
    const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
    const tasks = [];
    let inCode = false;
    let idx = 0;
    for (const line of lines) {
      if (/^(?:\s*>\s?)*```/.test(line)) { inCode = !inCode; continue; }
      if (inCode) continue;
      const m = TASK_LINE_RE.exec(line);
      if (!m) continue;
      tasks.push({ idx: idx++, done: m[2] !== ' ', text: m[4].trim() });
    }
    return tasks;
  }

  function toggleTask(md, targetIdx) {
    const raw = String(md ?? '');
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r\n|\n|\r/);
    let inCode = false;
    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (/^(?:\s*>\s?)*```/.test(lines[i])) { inCode = !inCode; continue; }
      if (inCode) continue;
      const m = TASK_LINE_RE.exec(lines[i]);
      if (!m) continue;
      if (idx === targetIdx) {
        const nextDone = m[2] === ' ';
        lines[i] = `${m[1]}[${nextDone ? 'x' : ' '}]${m[3]}${m[4]}`;
        return { ok: true, done: nextDone, text: lines.join(eol) };
      }
      idx++;
    }
    return { ok: false, done: false, text: raw };
  }

  if (typeof window !== 'undefined') {
    window.renderMarkdown = render;
    window.bbMd = { render, toggleTask, extractTasks };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { render, inline, safeUrl, toggleTask, extractTasks };
})();
