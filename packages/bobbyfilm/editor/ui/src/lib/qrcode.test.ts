import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { matrix, svg } from './qrcode.ts';

describe('qrcode matrix', () => {
  it('is square with the right version size', () => {
    const q = matrix('http://192.168.1.10:54321/f/abc');
    assert.equal(q.cells.length, q.size);
    assert.ok(q.cells.every((row) => row.length === q.size));
    // A short URL fits version 2 (25) or 3 (29).
    assert.ok(q.size >= 21 && q.size <= 29);
  });

  it('has the finder patterns in the three corners', () => {
    const { cells } = matrix('HELLO WORLD');
    const finder = (r: number, c: number) => {
      for (let dy = 0; dy < 7; dy++) for (let dx = 0; dx < 7; dx++) {
        const edge = dy === 0 || dy === 6 || dx === 0 || dx === 6;
        const core = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
        assert.equal(cells[r + dy][c + dx], edge || core, `finder at ${r + dy},${c + dx}`);
      }
    };
    const n = cells.length;
    finder(0, 0);
    finder(0, n - 7);
    finder(n - 7, 0);
  });

  it('has a dark module at the fixed position', () => {
    const { cells, size } = matrix('test');
    assert.equal(cells[size - 8][8], true);
  });

  it('grows with longer text', () => {
    const short = matrix('a').size;
    const long = matrix('http://192.168.1.10:54321/f/' + 'x'.repeat(60)).size;
    assert.ok(long > short);
  });

  it('encodes a long URL without failing', () => {
    const q = matrix('http://192.168.1.10:54321/f/' + 'x'.repeat(120));
    assert.equal(q.cells.length, q.size);
    assert.ok(q.cells.every((row) => row.length === q.size));
  });
});

describe('qrcode svg', () => {
  it('renders a valid SVG with a quiet zone', () => {
    const out = svg('http://192.168.1.10:54321/f/abc');
    assert.match(out, /^<svg /);
    assert.match(out, /viewBox="0 0 \d+ \d+"/);
    assert.match(out, /<rect width="/);
    assert.match(out, /<\/svg>$/);
    assert.ok(out.includes('<rect x='));
  });
});
