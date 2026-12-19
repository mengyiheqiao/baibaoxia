'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const pdfwrite = require('../lib/pdfwrite.js');

function makeMinimalPdf({ encrypted = false } = {}) {
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n',
  ];
  if (encrypted) {
    objs.push('4 0 obj\n<< /Filter /Standard /V 1 /R 2 >>\nendobj\n');
  }
  let body = '%PDF-1.4\n';
  const offs = [0];
  for (const o of objs) {
    offs.push(Buffer.byteLength(body, 'latin1'));
    body += o;
  }
  const xrefOff = Buffer.byteLength(body, 'latin1');
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \r\n`;
  for (let i = 1; i <= objs.length; i++) {
    xref += `${String(offs[i]).padStart(10, '0')} 00000 n \r\n`;
  }
  const trailer = `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R${encrypted ? ' /Encrypt 4 0 R' : ''} >>\nstartxref\n${xrefOff}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'latin1');
}

describe('lib/pdfwrite.js', () => {
  it('writes highlight, note, and ink annotations and removes them cleanly', () => {
    const base = makeMinimalPdf();
    const items = [
      { id: 'h1', type: 'highlight', page: 1, color: 'yellow', rects: [[10, 100, 120, 118]], text: 'hello' },
      { id: 'n1', type: 'note', page: 1, color: 'green', at: [50, 200], note: '中文便签' },
      { id: 'k1', type: 'ink', page: 1, color: 'red', width: 2, paths: [[[10, 10], [40, 50]]] },
    ];
    const r1 = pdfwrite.buildUpdate(base, items);
    assert.equal(r1.written, 3);
    const updated = Buffer.concat([base, r1.appendix]);
    const ids1 = pdfwrite.ourAnnotIds(updated);
    assert.equal(ids1.length, 3);

    const r2 = pdfwrite.buildUpdate(updated, []);
    const cleared = Buffer.concat([updated, r2.appendix]);
    assert.equal(pdfwrite.ourAnnotIds(cleared).length, 0);
  });

  it('rejects encrypted PDFs', () => {
    const encPdf = makeMinimalPdf({ encrypted: true });
    assert.throws(() => pdfwrite.open(encPdf), pdfwrite.PdfError);
  });

  it('decodes TIFF predictor 2 horizontal differencing', () => {
    // 2 rows, 4 cols, 1 color, 8 bpc
    const raw = Buffer.from([10, 5, 2, 3, 20, 1, 1, 1]);
    const out = pdfwrite.tiffUnpredict(raw, 4, 1, 8);
    assert.deepEqual([...out], [10, 15, 17, 20, 20, 21, 22, 23]);
  });
});
