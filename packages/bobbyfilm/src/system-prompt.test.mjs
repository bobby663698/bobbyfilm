import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { systemPrompt } from './system-prompt.mjs';
import { join } from 'node:path';
import { PLUGINS } from './plugins.mjs';
import { readManifest } from './plugin-manifest.mjs';
import { pluginsDir } from './plugins-dir.mjs';

test('the system prompt is a few lines: where the agent is, that skills say how, and in the app how to be with the person', () => {
  for (const where of ['terminal', 'app']) {
    const prompt = systemPrompt(where);
    assert.ok(prompt.split(/\s+/).length < (where === 'app' ? 250 : 140), `${where}: ${prompt.split(/\s+/).length} words`);
    /* an agent in a terminal is someone's own: how it talks with them is not BobbyFilm's to say */
    assert.equal(prompt.split('Reply in the language').length - 1, where === 'app' ? 1 : 0);
    assert.match(prompt, /`bobbyfilm skill <name>` prints one\./);
    assert.ok(!prompt.includes('<!--'), 'the marks of the file are not part of it');
  }
});

test('it holds nothing of any one kind of work: no plugin\'s file, command or name, no command but the ones that reach the skills and Editor', () => {
  /* what the plugins here declare (their manifests): the files they open, their actions' command words, their ids */
  const said = PLUGINS.flatMap((p) => [`\`${p.id}\``, `bobbyfilm ${p.id}`, ...(p.opens ?? []).filter((f) => !/[*?]/.test(f)),
    ...Object.entries(readManifest(join(pluginsDir(), p.id))?.manifest?.bobbyfilm?.actions ?? {}).flatMap(([name, a]) => [`bobbyfilm ${a?.command ?? name}`])]);
  for (const where of ['terminal', 'app']) {
    const prompt = systemPrompt(where);
    for (const word of said) {
      assert.ok(!prompt.includes(word), `${where}: ${word}`);
    }
    assert.deepEqual([...new Set(prompt.match(/`bobbyfilm[^`]*`/g))].sort(), [
      ...(where === 'terminal' ? ['`bobbyfilm <command> --help`', '`bobbyfilm open <folder>`'] : []), '`bobbyfilm skill <name>`',
    ].sort());
  }
});

test('an agent in a terminal is told how Editor is opened; one in the app, that it is open beside it', () => {
  assert.match(systemPrompt('terminal'), /`bobbyfilm open <folder>` starts Editor on a project/);
  assert.ok(!systemPrompt('terminal').includes('already open beside this chat'));
  assert.match(systemPrompt('app'), /Editor is open beside this chat/);
  /* in the app Editor is never opened: not a word of how it is */
  assert.ok(!systemPrompt('app').includes('bobbyfilm open'));
  assert.ok(!systemPrompt('app').includes('starts Editor on a project'));
  /* a text of another's with the same marks is read the same way */
  assert.equal(systemPrompt('app', 'A\n\n<!-- in a terminal -->\nT\n\n<!-- in the app -->\nP\n\n<!-- everywhere -->\nE\n'), 'A\n\nP\n\nE\n');
});

test('in the app it says how the person points at Editor and how to point back; what follows `#` is each skill\'s', () => {
  assert.match(systemPrompt('app'), /comes as numbered links after their message/);
  assert.match(systemPrompt('app'), /Point back with Markdown links to the project's files/);
  assert.ok(!systemPrompt('terminal').includes('numbered links'), 'a terminal has no chat to point in');
  for (const where of ['terminal', 'app']) assert.ok(!/#t=|xywh|#s\d/.test(systemPrompt(where)), `${where}: the film's links are the film skill's`);
});

test("`bobbyfilm --help` in the app leaves out what is never run there: opening Editor and updating it", () => {
  const cli = fileURLToPath(new URL('../bin/bobbyfilm.mjs', import.meta.url));
  const help = (agent) => spawnSync(process.execPath, [cli, '--help'], {
    encoding: 'utf8', env: { ...process.env, BOBBYFILM_AGENT: agent, BOBBYFILM_RUN: 'bobbyfilm', BOBBYFILM_NO_UPDATE_CHECK: '1' },
  }).stdout;
  const app = help('app:c1'), terminal = help('');
  for (const command of ['bobbyfilm open', 'bobbyfilm update']) {
    assert.ok(terminal.includes(command), `terminal: ${command}`);
    assert.ok(!app.includes(command), `app: ${command}`);
  }
  for (const text of [app, terminal]) {
    /* the film's and the media's words, theirs while a plugin on uses them (their actions' `command`) */
    assert.match(text, /bobbyfilm look \[target\] +look at the film \(the film's\)/);
    assert.match(text, /bobbyfilm get \[what\] +get media \(the media's\)/);
    assert.ok(!/bobbyfilm canvas|transition/.test(text), 'a plugin\'s actions are its own to say; no transitions');
  }
});
