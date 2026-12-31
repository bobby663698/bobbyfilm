// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { colourLabel, measureStill, planProductOverlay, productResearchRoute, scanProductAssets } from 'bobbyfilm/kernel/server/product-research';
import { FILM_FILE, clipSpan, filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { editProjectFilm, revOf } from './film.mjs';
import { ffmpegBin } from 'bobbyfilm/kernel/server/ffmpeg-bin';

const still = (file, hex) => {
  const run = spawnSync(ffmpegBin(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${hex}:s=160x90:d=1`, '-frames:v', '1', file], { encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
};
const io = () => ({
  readFilm: async (/** @type {string} */ root) => {
    const text = readFileSync(join(root, FILM_FILE), 'utf8');
    return { text, rev: revOf(text), value: readFilmFile(text).value };
  },
  editFilm: editProjectFilm,
});
const post = async (/** @type {string} */ root, /** @type {any} */ body) => {
  /** @type {any} */
  const res = { status: 0, body: null, writeHead(s) { this.status = s; }, end(t) { this.body = JSON.parse(t); } };
  await productResearchRoute({}, res, root, body, io());
  return { status: res.status, data: res.body };
};

test('scanProductAssets measures real pixels, dedupes byte-identical crops and never auto-confirms this_item', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-prod-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    still(join(dir, 'assets', 'Lady_Dior_本件.jpg'), '0x502010');
    still(join(dir, 'assets', 'Lady_Dior_同款_other.png'), '0x202020');
    copyFileSync(join(dir, 'assets', 'Lady_Dior_本件.jpg'), join(dir, 'assets', 'copy.jpg'));
    const m = measureStill(join(dir, 'assets', 'Lady_Dior_本件.jpg'));
    assert.equal(m.ok, true);
    assert.ok(m.luma > 0 && m.luma < 0.5, JSON.stringify(m));
    assert.equal(colourLabel(m), '棕/金色调');
    const untouched=scanProductAssets(dir,{cues:[{start:1,end:2,text:'Dior Saddle'}]});
    assert.ok(untouched.candidates.every(c=>c.review && !c.mayRepresentThisItem && c.insertAt===null));
    const exactCue=scanProductAssets(dir,{transcript:'Dior Saddle. Lady Dior.',cues:[
      {start:0,end:1,text:'Dior Saddle'},{start:4,end:6,text:'Lady Dior'}]});
    assert.equal(exactCue.candidates.find(c=>c.suggestedKind==='this_item').insertAt,4);
    const scan = scanProductAssets(dir, {
      relations:{'assets/Lady_Dior_本件.jpg':'this_item','assets/Lady_Dior_同款_other.png':'same_model_other'},
      transcript: '这是一款 Lady Dior 中号包，先看本件实拍，再看同款对比',
      cues: [{ start: 1.5, end: 3, text: '这是一款 Lady Dior 中号包' }],
      duration: 10,
    });
    assert.equal(scan.ok, true);
    assert.equal(scan.candidates.length, 2, 'byte-identical duplicate rejected');
    assert.equal(scan.rejected.length, 1);
    assert.match(scan.rejected[0].reason, /重复裁图/);
    const exact = scan.candidates.find((c) => c.kind === 'this_item');
    const other = scan.candidates.find((c) => c.kind === 'same_model_other');
    assert.equal(exact.brand, 'Dior');
    assert.equal(exact.mayRepresentThisItem, true);
    assert.equal(other.mayRepresentThisItem, false);
    assert.equal(other.review, true);
    assert.equal(exact.structure, 'unverified', 'structure is never invented');
    assert.ok(exact.insertAt !== null, 'matched spoken time from real transcript');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('product-research route inserts at spoken time, replaces source, hides clip and keeps exact undo snapshot', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bf-prod-route-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    still(join(dir, 'assets', 'a.png'), '0x502010');
    still(join(dir, 'assets', 'b.png'), '0x202020');
    writeFileSync(join(dir, FILM_FILE), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'v', src: 'assets/v.mp4', at: 0, time: [0, 4] }] }] }));
    const before = readFileSync(join(dir, FILM_FILE), 'utf8');
    const wrong=await post(dir,{action:'hide',clipId:'v'});
    assert.equal(wrong.data.reason,'NO_PRODUCT_OVERLAY');
    const changed=await post(dir,{action:'insert',file:'assets/a.png',at:0,sha256:'old-version'});
    assert.equal(changed.status,409);
    assert.equal(readFileSync(join(dir,FILM_FILE),'utf8'),before);
    const ins = await post(dir, { action: 'insert', file: 'assets/a.png', at: 2.25, kind: 'unconfirmed', id: 'prod-1' });
    assert.equal(ins.status, 200, JSON.stringify(ins.data));
    assert.equal(ins.data.ok, true);
    let v = readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value;
    const added = v.tracks.find((t) => t.clips.some((c) => c.id === 'prod-1'))?.clips.find((c) => c.id === 'prod-1');
    assert.equal(added.src, 'assets/a.png');
    assert.equal(added.at, 2.25);
    assert.equal(v.tracks[0].clips[0].id, 'prod-1', 'the product still must be above the opaque video');
    assert.deepEqual(added.time,[0,1.75]);
    assert.equal(clipSpan(added, NaN).length,1.75);
    const snapshot=readFileSync(join(dir,FILM_FILE),'utf8');
    const duplicate=await post(dir,{action:'insert',id:'prod-1',at:2.4,file:'assets/b.png',base:ins.data.rev});
    assert.equal(duplicate.status,409);
    assert.equal(duplicate.data.reason,'DUPLICATE_CLIP_ID');
    for (const action of ['replace','hide']) {
      for (const base of [undefined,'old']) {
        const refused=await post(dir,{action,clipId:'prod-1',file:'assets/b.png',base});
        assert.equal(refused.status,409);
      }
    }
    assert.equal(readFileSync(join(dir,FILM_FILE),'utf8'),snapshot);
    assert.match(String(added.attrs?.['data-bobbyfilm-product']), /未确认候选/);
    assert.equal(ins.data.undo.text, before);

    const rep = await post(dir, { action: 'replace', clipId: 'prod-1', file: 'assets/b.png', base: ins.data.rev });
    assert.equal(rep.data.ok, true);
    v = readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value;
    assert.equal(v.tracks.flatMap((t) => t.clips).find((c) => c.id === 'prod-1').src, 'assets/b.png');

    const meta=JSON.parse(v.tracks.flatMap(t=>t.clips).find(c=>c.id==='prod-1').attrs['data-bobbyfilm-product']);
    assert.equal(meta.file,'assets/b.png');
    assert.equal(meta.mayRepresentThisItem,false);
    const hide = await post(dir, { action: 'hide', clipId: 'prod-1', base: rep.data.rev });
    assert.equal(hide.data.ok, true, JSON.stringify(hide.data));
    v = readFilmFile(readFileSync(join(dir, FILM_FILE), 'utf8')).value;
    assert.equal(v.tracks.flatMap((t) => t.clips).some((c) => c.id === 'prod-1'), false);

    const bad = await post(dir, { action: 'insert', file: 'assets/nope.mp4', at: 1 });
    assert.equal(bad.data.ok, false);
    assert.equal(bad.data.reason, 'NOT_IMAGE');
    assert.equal(planProductOverlay(v, { action: 'insert', file: 'assets/a.png', at: -1 }).reason, 'NO_TIME');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('overlay uses the visible clip interval, cannot extend a film or collide with a non-product id', () => {
  const film={tracks:[{ clips:[{id:'v',src:'assets/v.mp4',at:1,time:[2,8],speed:2}] }]};
  const insert=(extra={})=>planProductOverlay(film,{action:'insert',id:'detail',file:'assets/a.png',at:1.5,...extra});
  assert.equal(insert({id:'v'}).reason,'DUPLICATE_CLIP_ID');
  assert.equal(insert({at:4}).reason,'OUTSIDE_FILM');
  assert.equal(insert({top:1100}).reason,'BAD_PLACEMENT');
  assert.equal(insert({top:0,left:0}).ok,true);
  assert.equal(insert({duration:0}).reason,'BAD_DURATION');
  assert.equal(insert({duration:-1}).reason,'BAD_DURATION');
  assert.equal(insert({duration:0.6}).meta.duration,0.6);
  assert.equal(insert({at:3.2,duration:3}).meta.duration,0.8);
});
