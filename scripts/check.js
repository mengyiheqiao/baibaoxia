// 检查所有 .js 和 .json 有没有语法错误：npm run check
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const SRC = path.resolve(__dirname, '..');
let bad = 0, n = 0;
function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    if (f === 'node_modules' || f === 'dist' || f.startsWith('.')) continue;
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) { walk(p); continue; }
    const rel = path.relative(SRC, p);
    try {
      if (/\.json$/i.test(f)) { JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); n++; }
      else if (/\.(js|mjs|cjs)$/i.test(f)) { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); n++; }
    } catch (e) { bad++; console.log('✗', rel, '\n ', String(e.stderr || e.message).trim().split('\n').slice(0, 4).join('\n  ')); }
  }
}
walk(SRC);

function failCheck(label, detail) {
  bad++;
  console.log('✗', label, '\n ', detail);
}
function verPair(v) {
  const m = /^(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// 一致性与安全基线检查
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8'));
  const pkgVer = String(pkg.version || '');
  const appJs = fs.readFileSync(path.join(SRC, 'public', 'app.js'), 'utf8');
  const mVer = /const APP_VERSION = '([^']+)'/.exec(appJs);
  if (!mVer || mVer[1] !== pkgVer) failCheck('版本一致', `public/app.js APP_VERSION=${mVer ? mVer[1] : '缺失'}，package.json=${pkgVer}`);

  const boxA = fs.readFileSync(path.join(SRC, 'public', 'box.html'));
  const boxB = fs.readFileSync(path.join(SRC, 'docs', 'box', 'index.html'));
  if (Buffer.compare(boxA, boxB) !== 0) failCheck('末影箱网页版同步', 'public/box.html 与 docs/box/index.html 不一致');

  const curPair = verPair(pkgVer);
  const skinsDir = path.join(SRC, 'public', 'skins');
  if (curPair && fs.existsSync(skinsDir)) {
    for (const d of fs.readdirSync(skinsDir)) {
      const jf = path.join(skinsDir, d, 'skin.json');
      if (!fs.existsSync(jf)) continue;
      const sj = JSON.parse(fs.readFileSync(jf, 'utf8').replace(/^﻿/, ''));
      const sp = verPair(sj['适配'] || sj.fit);
      if (!sp || sp[0] < curPair[0] || (sp[0] === curPair[0] && sp[1] < curPair[1])) {
        failCheck(`皮肤适配版本 (${d})`, `skin.json 适配=${sj['适配'] || sj.fit || '缺失'}，低于 ${curPair.join('.')}`);
      }
    }
  }

  for (const rel of ['public/index.html', 'public/app.js', 'public/pdfview.js']) {
    const src = fs.readFileSync(path.join(SRC, rel), 'utf8');
    const hit = /(?<!\.)\bon(?:click|focus|change|error|load)\s*=\s*["']/i.exec(src);
    if (hit) failCheck(`内联事件 (${rel})`, `发现 ${hit[0]}`);
  }

  const srv = fs.readFileSync(path.join(SRC, 'server.js'), 'utf8');
  if (/\bexec\s*\(\s*[`'"]/.test(srv) || /\brequire\(['"]child_process['"]\)[^;\n]*\bexec\b/.test(srv) || /\{[^}]*\bexec\b[^}]*\}\s*=\s*require\(['"]child_process['"]\)/.test(srv)) {
    failCheck('server.js Shell 安全', '不允许使用 child_process.exec，请改用 execFile');
  }
} catch (e) {
  failCheck('基线检查', e.message || String(e));
}

console.log(bad ? `\n${bad} 个文件或检查有问题` : `${n} 个文件语法和基线检查都没问题`);
process.exit(bad ? 1 : 0);
