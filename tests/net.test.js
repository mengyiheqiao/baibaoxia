'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('../lib/net.js');

describe('lib/net.js redirect hardening', () => {
  const servers = [];
  after(async () => {
    await Promise.all(servers.map(s => new Promise(r => s.close(() => r()))));
  });

  function listen(handler) {
    return new Promise(resolve => {
      const s = http.createServer(handler);
      servers.push(s);
      s.listen(0, '127.0.0.1', () => resolve({ server: s, url: `http://127.0.0.1:${s.address().port}` }));
    });
  }

  it('strips Authorization and Cookie on cross-origin redirect and preserves on same-origin', async () => {
    const target = await listen((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ method: req.method, auth: req.headers.authorization || null, cookie: req.headers.cookie || null, ct: req.headers['content-type'] || null }));
    });
    const src = await listen((req, res) => {
      if (req.url === '/same') {
        res.writeHead(302, { Location: '/echo' });
        return res.end();
      }
      if (req.url === '/echo') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ auth: req.headers.authorization || null, cookie: req.headers.cookie || null }));
      }
      if (req.url === '/cross') {
        res.writeHead(302, { Location: target.url + '/dest' });
        return res.end();
      }
      res.writeHead(404); res.end();
    });

    const same = await net.request(src.url + '/same', { headers: { Authorization: 'Bearer sec', Cookie: 'a=1' } });
    const sameJson = JSON.parse(same.body.toString('utf8'));
    assert.equal(sameJson.auth, 'Bearer sec');
    assert.equal(sameJson.cookie, 'a=1');

    const cross = await net.request(src.url + '/cross', {
      method: 'POST',
      body: JSON.stringify({ hi: 1 }),
      headers: { Authorization: 'Bearer sec', Cookie: 'a=1', 'Content-Type': 'application/json' },
    });
    const crossJson = JSON.parse(cross.body.toString('utf8'));
    assert.equal(crossJson.method, 'GET');
    assert.equal(crossJson.auth, null);
    assert.equal(crossJson.cookie, null);
    assert.equal(crossJson.ct, null);
  });
});
