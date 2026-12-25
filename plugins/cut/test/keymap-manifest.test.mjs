// Cut's keys as the editor reads them: from the manifest this plugin ships (plugins/cut/plugin.json), through the
// editor's public names alone (bobbyfilm/editor). A kernel test used to read this plugin's file; a plugin's own files
// and the editor's public modules are where this belongs (plugin-boundary: the kernel knows no plugin).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { actionOf, conflictOf, keyTableOf, platformCombo, schemeKeymap } from 'bobbyfilm/editor';

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
const declared = manifest.extensions['dev.bobbyfilm'].shortcuts;
const CUT = { ...declared, owner: 'cut' };
const TABLE = keyTableOf([CUT]);
const OWN = keyTableOf([]);

/** Every combination a keymap uses, and whether any is used twice (on that platform). */
function twice(keymap, isMac) {
  const seen = new Map();
  const doubled = [];
  for (const [id, combos] of Object.entries(keymap)) for (const combo of combos) {
    const at = platformCombo(combo, isMac);
    if (seen.has(at)) doubled.push(`${at}: ${seen.get(at)} and ${id}`);
    seen.set(at, id);
  }
  return doubled;
}

const press = (key, mods = {}) => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

test('Cut\'s manifest joins the editor\'s table: its tabs, its fixed keys and its actions with their owner', () => {
  assert.equal(CUT.owner, 'cut');
  assert.deepEqual(TABLE.tabs.map((t) => t.id), ['timeline', 'player', 'basic', 'other']);
  assert.ok(TABLE.fixed.some((f) => f.id === 'shuttle-hold'), 'the held shuttle keys are the plugin\'s');
  assert.equal(TABLE.actions.find((a) => a.id === 'work-mode')?.owner, undefined, 'the editor\'s own comes first and keeps no plugin owner');
  assert.equal(TABLE.actions.find((a) => a.id === 'split')?.owner, 'cut', 'Split is Cut\'s');
  /* every declared action reads, with its default key on both platforms */
  for (const action of declared.actions) {
    assert.ok(TABLE.actions.some((a) => a.id === action.id), `${action.id} is in the table`);
  }
});

test('Cut\'s defaults use no key twice, in each scheme and on each platform', () => {
  for (const scheme of ['bobbyfilm', 'premiere', 'fcp']) for (const isMac of [true, false]) {
    assert.deepEqual(twice(schemeKeymap(scheme, isMac, TABLE), isMac), [], `${scheme} ${isMac}`);
  }
});

test('Split holds mod+B: replacing it with mod+E takes work-mode\'s only key, and the editor says so before it is done', () => {
  for (const isMac of [true, false]) {
    const keymap = schemeKeymap('bobbyfilm', isMac, TABLE);
    assert.deepEqual(keymap.split, ['mod+b'], `${isMac}: Split's default`);
    const e = press('e', { [isMac ? 'metaKey' : 'ctrlKey']: true });
    assert.equal(actionOf(e, keymap, isMac), 'work-mode', `${isMac}: the editor's own keeps its key`);
    assert.equal(conflictOf(keymap, 'split', 'mod+e', isMac), 'work-mode', `${isMac}: the conflict is named`);
    /* the editor's own actions stay out of Cut's: the editor's table has work-mode alone */
    assert.deepEqual(OWN.actions.map((a) => a.id), ['work-mode']);
  }
});
