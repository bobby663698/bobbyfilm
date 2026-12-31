import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskCss, maskOf, maskStackOf, maskStrokeOf, penMask, type PenPoint } from './clip-mask.ts';
import { fromLocal, penPointAt } from './stage-mask.ts';

const pts: PenPoint[] = [{x:3,y:5}, {x:91.125,y:20}, {x:50,y:35}, {x:50,y:95}, {x:2,y:97}];
const landscape = { w: 1920, h: 1080 };
const portrait = { w: 1080, h: 1920 };

test('pen round trips a concave path and its inverse without owning crop, fade or grade', () => {
  const props: Record<string,string> = {'mask-image': 'linear-gradient(to right, transparent, #000 15%)', 'clip-path': 'inset(4% 0)', filter:'contrast(1.1)'};
  for (const inverse of [false,true]) {
    const shape = penMask(pts, inverse)!;
    assert.equal(shape.shape, 'pen');
    const style = maskCss(k=>props[k], shape, portrait, {width:3,position:'center',color:'#aabbcc'})!;
    assert.equal('clip-path' in style,false);
    assert.match(style.filter!,/^contrast\(1\.1\)/);
    assert.equal(maskStrokeOf(style.filter!)!.width,3);
    const stack = maskStackOf(style['mask-image']!,style['mask-composite']!,landscape);
    assert.deepEqual(stack.shape,shape);
    assert.deepEqual(stack.fadeLayers,[props['mask-image']]);
    const cleared = maskCss(k=>style[k as keyof typeof style] ?? undefined, null, landscape)!;
    assert.equal(cleared.filter,'contrast(1.1)');
    assert.equal(cleared['mask-image'],props['mask-image']);
  }
});

test('reject incomplete, out-of-frame, crossed or collapsed paths before writing', () => {
  const [a,b,c,d] = [{x:0,y:0},{x:50,y:0},{x:60,y:50},{x:0,y:80}] as const;
  for(const bad of [[],[a,b],[a,b,a],[a,b,{x:90,y:0}],[a,c,b,d],[a,b,{x:0,y:NaN}],[a,b,{x:0,y:101}],Array(512).fill(a)]) {
    assert.equal(penMask(bad),null);
    assert.equal(maskCss(()=>undefined,{...penMask(pts)!,points:bad}),null);
  }
});

test('never take ownership of arbitrary SVG annotations or markup', () => {
  const mask=penMask(pts)!;
  const url=maskCss(()=>undefined,mask)!['mask-image']!;
  assert.ok(url.includes('polygon'));
  for(const bad of [url.replace('polygon','polygon fill="red"'),url.replace('91.125','1000'),url.replace('91.125','NaN')]) {
    assert.equal(maskOf(bad,undefined),null);
    assert.equal(maskCss(k=>k==='mask-image'?bad:undefined,mask),null);
  }
});

test('pen point geometry follows rotated clips, repositions on a resized stage and clamps drags at edges', () => {
  for(const r of [0,31,90,-122]){
    const frame={...portrait,cx:450,cy:313,r};
    assert.deepEqual(penPointAt(frame,fromLocal(frame,{x:270,y:1440})),{x:25,y:75});
    assert.deepEqual(penPointAt(frame,fromLocal(frame,{x:-9,y:2600})),{x:0,y:100});
  }
});
