// 皮肤：像游戏 mod 一样，一个 .bbskin 文件（其实是 zip）就是一套皮肤。
// 里面至少有 skin.json（名字、作者等）和 skin.css（样式），可以再带图片、字体、preview.png。
// 皮肤只能改样子，不能带程序：只收下面这些类型的文件，CSS 里的外部网址也会被去掉。
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip } = require('./docs');
const { removeTree } = require('./fsx');

const ALLOWED = new Set(['.css', '.json', '.moc3', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.woff', '.woff2', '.ttf', '.otf', '.txt', '.md']);
const MAX_ZIP = 30 * 1024 * 1024;
const MAX_TOTAL = 60 * 1024 * 1024;
const MAX_FILES = 600;

const pick = (o, ...keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };

function readMeta(dir) {
  let j = {};
  try { j = JSON.parse(fs.readFileSync(path.join(dir, 'skin.json'), 'utf8').replace(/^﻿/, '')) || {}; } catch { return null; }
  if (!fs.existsSync(path.join(dir, 'skin.css'))) return null;
  const colors = pick(j, '色板', 'colors');
  return {
    name: String(pick(j, '名字', 'name') || path.basename(dir)).slice(0, 40),
    author: String(pick(j, '作者', 'author') || '').slice(0, 40),
    version: String(pick(j, '版本', 'version') || '').slice(0, 20),
    fit: String(pick(j, '适配', 'fit', 'app') || '').slice(0, 20),
    desc: String(pick(j, '说明', 'description') || '').slice(0, 200),
    colors: Array.isArray(colors) ? colors.filter(c => /^#[0-9a-f]{3,8}$/i.test(String(c))).slice(0, 6) : [],
    hasPrivate: !!pick(j, '私密', 'private'),
    preview: fs.existsSync(path.join(dir, 'preview.png')) ? 'preview.png' : null,
    mascot: readMascot(dir, pick(j, '看板娘', 'mascot')),
  };
}

// 看板娘：皮肤自带的一套立绘，每个表情一张图。只认皮肤文件夹里的图片。
const MASCOT_MOODS = ['待机', '待机-闭眼', '思考', '说话', '找到了', '开心', '惊讶', '困', '玩游戏'];
function readMascot(dir, m) {
  if (!m || typeof m !== 'object') return null;
  const imgs = m['图片'] || m.images || {};
  const images = {};
  for (const mood of MASCOT_MOODS) {
    const rel = String(imgs[mood] || '').replace(/\\/g, '/');
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..') || !/\.(png|webp|gif|jpe?g)$/i.test(rel)) continue;
    if (fs.existsSync(path.join(dir, rel))) images[mood] = rel;
  }
  // Live2D 模型：指向皮肤里的 .model3.json；每种心情可以配动作、表情、参数
  let live2d = null;
  const l2 = String(m.live2d || m['Live2D'] || m['模型'] || '').replace(/\\/g, '/');
  if (l2 && !l2.startsWith('/') && !l2.split('/').includes('..') && /\.model3\.json$/i.test(l2) && fs.existsSync(path.join(dir, l2))) {
    const src = m['心情'] || m.moods || {};
    const moods = {};
    const str = v => (typeof v === 'string' ? v.slice(0, 60) : '');
    for (const mood of MASCOT_MOODS) {
      const v = src[mood];
      if (!v || typeof v !== 'object') continue;
      const params = {};
      const ps = v['参数'] || v.params || {};
      for (const [k, val] of Object.entries(ps)) if (/^[A-Za-z0-9_]{1,40}$/.test(k) && Number.isFinite(Number(val))) params[k] = Number(val);
      moods[mood] = { motion: str(v['动作'] || v.motion), expression: str(v['表情'] || v.expression), params };
    }
    const num = (v, d, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
    live2d = {
      model: l2, moods,
      scale: num(m['缩放'] ?? m.scale, 1, 0.2, 6),
      x: num(m['左右'] ?? m.x, 0, -1, 1),
      y: num(m['上下'] ?? m.y, 0, -1, 1),
      mouth: str(m['张嘴参数']) || 'ParamMouthOpenY',
    };
  }
  if (!images['待机'] && !live2d) return null;
  return { name: String(m['名字'] || m.name || '').slice(0, 20), images, live2d, private: !!(m['私密区'] || m.private) };
}

// roots: [{ dir, prefix, builtin }]
function listSkins(roots) {
  const out = [];
  for (const r of roots) {
    if (!fs.existsSync(r.dir)) continue;
    let names = [];
    try { names = fs.readdirSync(r.dir); } catch { continue; }
    for (const n of names.sort()) {
      if (n.startsWith('.')) continue;
      const d = path.join(r.dir, n);
      try { if (!fs.statSync(d).isDirectory()) continue; } catch { continue; }
      const meta = readMeta(d);
      if (!meta) continue;
      out.push({ id: r.prefix + n, builtin: !!r.builtin, ...meta });
    }
  }
  return out;
}

function unescapeCss(s) {
  return String(s).replace(/\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?|\\([^\n\r\f])/g, (_, hex, ch) => {
    if (hex !== undefined) {
      const cp = parseInt(hex, 16);
      if (cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd';
      try { return String.fromCodePoint(cp); } catch { return '\ufffd'; }
    }
    return ch;
  });
}

function isSafeCssUrl(raw) {
  let val = unescapeCss(raw).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  }
  if (!val) return true;
  if (/^data:image\/(?:png|jpe?g|gif|webp|svg\+xml)(?:;charset=[^;,]+)?(?:;base64)?,/i.test(val)) return true;
  if (val.startsWith('//') || val.includes('..') && val.split(/[\\/]/).includes('..')) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(val)) return false;
  return true;
}

function readBalancedParens(s, openIdx) {
  let depth = 0, quote = '';
  for (let i = openIdx; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '\\') { i++; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return s.length - 1;
}

function isSafeImageSet(args) {
  let i = 0;
  while (i < args.length) {
    const ch = args[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      while (j < args.length) {
        if (args[j] === '\\') { j += 2; continue; }
        if (args[j] === q) break;
        j++;
      }
      const lit = args.slice(i, Math.min(args.length, j + 1));
      // 跳过 type("image/png") 这类参数里的 MIME 字符串
      const prev = args.slice(0, i).trimEnd();
      if (!/type\s*\($/i.test(prev) && !isSafeCssUrl(lit)) return false;
      i = j + 1;
      continue;
    }
    if (/[a-zA-Z\\_-]/.test(ch)) {
      let j = i;
      while (j < args.length && (/[a-zA-Z0-9_-]/.test(args[j]) || args[j] === '\\')) {
        if (args[j] === '\\' && j + 1 < args.length) j += 2; else j++;
      }
      const ident = unescapeCss(args.slice(i, j)).toLowerCase();
      let k = j;
      while (k < args.length && /\s/.test(args[k])) k++;
      if (args[k] === '(') {
        const end = readBalancedParens(args, k);
        if (ident === 'url' && !isSafeCssUrl(args.slice(k + 1, end))) return false;
        if ((ident === 'image-set' || ident === '-webkit-image-set') && !isSafeImageSet(args.slice(k + 1, end))) return false;
        i = end + 1;
        continue;
      }
      i = j;
      continue;
    }
    i++;
  }
  return true;
}

// 去掉 CSS 里会去外网拿东西或执行表达式的写法（@import/@charset/@namespace、外部网址、image-set、expression、behavior、-moz-binding），
// 先删注释再解转义，防止 @im/**/port、u\72l(...) 之类绕过。
function sanitizeCss(css) {
  let s = String(css).replace(/\0/g, '').replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');
  let out = '';
  let i = 0;
  let quote = '';
  while (i < s.length) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\' && i + 1 < s.length) { out += s.slice(i, i + 2); i += 2; continue; }
      if (ch === quote) quote = '';
      out += ch; i++; continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; i++; continue; }
    if (ch === '@') {
      let j = i + 1;
      while (j < s.length && !/[\s;{}()'"\/]/.test(s[j])) {
        if (s[j] === '\\' && j + 1 < s.length) {
          const hex = /^\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/.exec(s.slice(j));
          j += hex ? hex[0].length : 2;
        } else j++;
      }
      const rule = unescapeCss(s.slice(i + 1, j)).toLowerCase();
      if (rule === 'import' || rule === 'charset' || rule === 'namespace') {
        let q = '';
        let k = j;
        while (k < s.length) {
          const c = s[k];
          if (q) { if (c === '\\') { k += 2; continue; } if (c === q) q = ''; k++; continue; }
          if (c === '"' || c === "'") { q = c; k++; continue; }
          if (c === ';') { k++; break; }
          if (c === '{') {
            let depth = 0;
            while (k < s.length) {
              if (s[k] === '{') depth++;
              else if (s[k] === '}' && --depth === 0) { k++; break; }
              k++;
            }
            break;
          }
          k++;
        }
        i = k;
        continue;
      }
    }
    if (/[a-zA-Z\\_-]/.test(ch)) {
      let j = i;
      while (j < s.length && (/[a-zA-Z0-9_-]/.test(s[j]) || s[j] === '\\')) {
        if (s[j] === '\\' && j + 1 < s.length) {
          const hex = /^\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/.exec(s.slice(j));
          j += hex ? hex[0].length : 2;
        } else j++;
      }
      const rawName = s.slice(i, j);
      const name = unescapeCss(rawName).toLowerCase();
      let k = j;
      while (k < s.length && /\s/.test(s[k])) k++;
      if ((name === 'behavior' || name === '-moz-binding') && s[k] === ':') {
        let m = k + 1, q = '';
        while (m < s.length) {
          const c = s[m];
          if (q) { if (c === '\\') { m += 2; continue; } if (c === q) q = ''; m++; continue; }
          if (c === '"' || c === "'") { q = c; m++; continue; }
          if (c === ';') { m++; break; }
          if (c === '}') break;
          m++;
        }
        i = m;
        continue;
      }
      if (s[k] === '(') {
        const end = readBalancedParens(s, k);
        const args = s.slice(k + 1, end);
        if (name === 'expression') { out += 'none'; i = end + 1; continue; }
        if (name === 'url') {
          out += isSafeCssUrl(args) ? s.slice(i, end + 1) : 'none';
          i = end + 1;
          continue;
        }
        if (name === 'image-set' || name === '-webkit-image-set') {
          out += isSafeImageSet(args) ? s.slice(i, end + 1) : 'none';
          i = end + 1;
          continue;
        }
      }
      out += rawName;
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function slugOf(s) {
  const t = String(s || '').replace(/\.(bbskin|zip)$/i, '').replace(/[^\w一-龥-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  return t || 'skin';
}

function importSkin(buf, fileName, destRoot) {
  if (!buf || !buf.length) return { ok: false, message: '文件是空的。' };
  if (buf.length > MAX_ZIP) return { ok: false, message: '皮肤文件太大了（超过 30MB）。' };
  let zip;
  try { zip = readZip(buf); } catch { return { ok: false, message: '这不是皮肤文件：皮肤应该是 .bbskin（zip 格式）。' }; }
  const names = zip.names().filter(n => !n.endsWith('/') && !/(^|\/)(__MACOSX|\.DS_Store)/.test(n));
  if (names.length > MAX_FILES) return { ok: false, message: '皮肤里的文件太多了。' };
  // 允许整个皮肤套在一个文件夹里
  const jsonPath = names.find(n => /(^|\/)skin\.json$/.test(n) && n.split('/').length <= 2);
  if (!jsonPath) return { ok: false, message: '皮肤里没有 skin.json，不是有效的皮肤。' };
  const base = jsonPath.slice(0, -'skin.json'.length);
  if (!names.includes(base + 'skin.css')) return { ok: false, message: '皮肤里没有 skin.css，不是有效的皮肤。' };

  let meta = {};
  try { meta = JSON.parse(zip.get(jsonPath).toString('utf8').replace(/^﻿/, '')) || {}; } catch { return { ok: false, message: 'skin.json 格式不对。' }; }
  const display = pick(meta, '名字', 'name') || fileName;
  let slug = slugOf(display);
  fs.mkdirSync(destRoot, { recursive: true });
  // 同名皮肤：如果是同一套（名字一样）就覆盖成新版，否则加后缀
  const target = path.join(destRoot, slug);
  const tmp = path.join(destRoot, '.导入中-' + Date.now());
  let total = 0, skipped = 0;
  try {
    fs.mkdirSync(tmp, { recursive: true });
    for (const n of names) {
      if (!n.startsWith(base)) continue;
      const rel = path.posix.normalize(n.slice(base.length));
      if (!rel || rel.startsWith('..') || path.posix.isAbsolute(rel) || rel.split('/').some(p => p.startsWith('.'))) { skipped++; continue; }
      const ext = path.extname(rel).toLowerCase();
      if (!ALLOWED.has(ext)) { skipped++; continue; }
      let data = zip.get(n);
      if (!data) continue;
      total += data.length;
      if (total > MAX_TOTAL) throw new Error('皮肤解开以后太大了（超过 60MB）。');
      if (ext === '.css') data = Buffer.from(sanitizeCss(data.toString('utf8')), 'utf8');
      const out = path.join(tmp, ...rel.split('/'));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, data);
    }
    if (!readMeta(tmp)) throw new Error('皮肤内容不完整。');
    const replaced = fs.existsSync(target);
    if (replaced) removeTree(target);
    fs.renameSync(tmp, target);
    return { ok: true, slug, replaced, skipped, meta: readMeta(target) };
  } catch (e) {
    try { removeTree(tmp); } catch {}
    return { ok: false, message: e.message || '导入失败' };
  }
}

module.exports = { listSkins, importSkin, sanitizeCss, readMeta };
