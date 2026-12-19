'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeCss } = require('../lib/skins.js');

describe('lib/skins.js sanitizeCss', () => {
  it('strips obfuscated at-rules, urls, image-set, expression, behavior, and -moz-binding', () => {
    const evil = [
      '@im/**/port url("https://evil.com/a.css");',
      '@\\69mport "https://evil.com/b.css";',
      '@charset "UTF-8";',
      '@namespace url(http://www.w3.org/1999/xhtml);',
      'a { background: u\\72l(https://evil.com/bg.png); }',
      'b { background: url("//evil.com/x.png"); }',
      'c { background: url("data:text/html,<script>alert(1)</script>"); }',
      'd { background: image-set("https://evil.com/a.png" 1x, url(./local.png) 2x); }',
      'e { background: -webkit-image-set(url(https://evil.com/b.png) 1x); }',
      'f { width: expr/**/ession(alert(1)); }',
      'g { behavior: url(evil.htc); color: red; }',
      'h { -moz-binding: url("https://evil.com/x.xml#xss"); }',
    ].join('\n');
    const out = sanitizeCss(evil);
    assert.ok(!/evil\.com/i.test(out), 'external domain leaked: ' + out);
    assert.ok(!/@import|@charset|@namespace/i.test(out), 'at-rule leaked: ' + out);
    assert.ok(!/expression\s*\(/i.test(out), 'expression leaked: ' + out);
    assert.ok(!/behavior\s*:/i.test(out), 'behavior leaked: ' + out);
    assert.ok(!/-moz-binding\s*:/i.test(out), '-moz-binding leaked: ' + out);
    assert.ok(/color:\s*red/.test(out), 'safe declaration dropped');
  });

  it('preserves safe local URLs and image data URIs', () => {
    const ok = `
      @font-face { src: url(./fonts/a.woff2) format('woff2'); }
      body { background: url('./images/bg.svg') no-repeat; }
      .icon { mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E"); }
    `;
    const out = sanitizeCss(ok);
    assert.ok(out.includes('url(./fonts/a.woff2)'));
    assert.ok(out.includes("url('./images/bg.svg')"));
    assert.ok(out.includes('data:image/svg+xml,'));
  });
});
