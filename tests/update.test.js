'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const updater = require('../lib/update.js');
const { makeZip } = require('../lib/zipw.js');
const { removeTree } = require('../lib/fsx.js');

const temps = [];
const tmpDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bbx-upd-')); temps.push(d); return d; };
after(() => { for (const d of temps) try { removeTree(d); } catch {} });

describe('lib/update.js', () => {
  it('cmpVer and safeRel behave correctly', () => {
    assert.equal(updater.cmpVer('0.21.0', '0.20.9'), 1);
    assert.equal(updater.cmpVer('0.9.0', '0.10.0'), -1);
    assert.equal(updater.cmpVer('1.2.3', '1.2.3'), 0);
    assert.equal(updater.safeRel('public/app.js'), 'public/app.js');
    assert.equal(updater.safeRel('../server.js'), null);
    assert.equal(updater.safeRel('tools.json'), null);
    assert.equal(updater.safeRel('记忆区/a.md'), null);
  });

  it('syntaxError catches broken .mjs syntax and accepts valid .mjs', () => {
    assert.ok(updater.syntaxError('public/bad.mjs', Buffer.from('export const x = (;')));
    assert.equal(updater.syntaxError('public/ok.mjs', Buffer.from('export const x = 1;\n')), null);
    assert.ok(updater.syntaxError('manifest.json', Buffer.from('{bad')));
    assert.ok(updater.syntaxError('lib/bad.js', Buffer.from('function ( {}')));
  });

  it('apply() rolls back replaced files when a later rename fails', () => {
    const codeRoot = tmpDir();
    const backupRoot = tmpDir();
    fs.mkdirSync(path.join(codeRoot, 'public'), { recursive: true });
    fs.writeFileSync(path.join(codeRoot, 'public', 'a.js'), 'old-a');
    fs.writeFileSync(path.join(codeRoot, 'public', 'b.js'), 'old-b');

    const origRename = fs.renameSync;
    fs.renameSync = (src, dst) => {
      if (String(dst).endsWith(path.join('public', 'b.js'))) {
        const err = new Error('busy'); err.code = 'EACCES'; throw err;
      }
      return origRename(src, dst);
    };
    const info = {
      current: '0.21.0',
      version: '0.21.1',
      files: ['public/a.js', 'public/b.js'],
      remove: [],
      zip: { get: rel => Buffer.from(rel === 'public/a.js' ? 'new-a' : 'new-b') },
    };
    try {
      const r = updater.apply(info, codeRoot, backupRoot);
      assert.equal(r.ok, false);
      assert.equal(fs.readFileSync(path.join(codeRoot, 'public', 'a.js'), 'utf8'), 'old-a');
      assert.equal(fs.readFileSync(path.join(codeRoot, 'public', 'b.js'), 'utf8'), 'old-b');
    } finally {
      fs.renameSync = origRename;
    }
  });

  it('apply() restores both replaced and removed files when a later remove fails', () => {
    const codeRoot = tmpDir();
    const backupRoot = tmpDir();
    fs.mkdirSync(path.join(codeRoot, 'public'), { recursive: true });
    fs.writeFileSync(path.join(codeRoot, 'public', 'a.js'), 'old-a');
    fs.writeFileSync(path.join(codeRoot, 'public', 'r1.js'), 'old-r1');
    fs.writeFileSync(path.join(codeRoot, 'public', 'r2.js'), 'old-r2');

    const origUnlink = fs.unlinkSync;
    fs.unlinkSync = p => {
      if (String(p).endsWith(path.join('public', 'r2.js'))) {
        const err = new Error('denied'); err.code = 'EPERM'; throw err;
      }
      return origUnlink(p);
    };
    const info = {
      current: '0.21.0',
      version: '0.21.1',
      files: ['public/a.js'],
      remove: ['public/r1.js', 'public/r2.js'],
      zip: { get: () => Buffer.from('new-a') },
    };
    try {
      const r = updater.apply(info, codeRoot, backupRoot);
      assert.equal(r.ok, false);
      assert.equal(fs.readFileSync(path.join(codeRoot, 'public', 'a.js'), 'utf8'), 'old-a');
      assert.equal(fs.readFileSync(path.join(codeRoot, 'public', 'r1.js'), 'utf8'), 'old-r1');
      assert.equal(fs.readFileSync(path.join(codeRoot, 'public', 'r2.js'), 'utf8'), 'old-r2');
    } finally {
      fs.unlinkSync = origUnlink;
    }
  });
});
