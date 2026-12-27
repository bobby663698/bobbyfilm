// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { installMainFaultHandlers } from './main-faults.mjs';

test('main-process faults are written to the log and to problems', () => {
  const target = new EventEmitter();
  const lines = [], problems = [];
  const uninstall = installMainFaultHandlers({
    log: (line) => lines.push(line),
    problem: (step, what, code) => problems.push({ step, what, code }),
  }, target);

  target.emit('uncaughtException', new Error('boom'));
  target.emit('unhandledRejection', 'rejected reason');

  assert.equal(lines.length, 2);
  assert.match(lines[0], /uncaughtException: Error: boom/);
  assert.match(lines[1], /unhandledRejection: rejected reason/);
  assert.equal(problems.length, 2);
  assert.equal(problems[0].step, 'uncaughtException');
  assert.equal(problems[0].code, 'MAIN_FAULT');
  assert.equal(problems[1].step, 'unhandledRejection');
  uninstall();
});

test('uninstalling stops recording', () => {
  const target = new EventEmitter();
  let count = 0;
  const uninstall = installMainFaultHandlers({ log: () => { count += 1; }, problem: () => {} }, target);
  uninstall();
  target.emit('uncaughtException', new Error('after uninstall'));
  assert.equal(count, 0);
});

test('a repeating fault is recorded once in a time window', () => {
  const target = new EventEmitter();
  let time = 1000, count = 0;
  const uninstall = installMainFaultHandlers({
    log: () => { count += 1; }, problem: () => {}, now: () => time, throttleMs: 10_000,
  }, target);
  target.emit('uncaughtException', new Error('same'));
  target.emit('uncaughtException', new Error('same'));
  assert.equal(count, 1);
  time += 10_000;
  target.emit('uncaughtException', new Error('same'));
  assert.equal(count, 2);
  target.emit('uncaughtException', new Error('different'));
  assert.equal(count, 3);
  uninstall();
});

test('a failing log or problem recorder does not mask the fault', () => {
  const target = new EventEmitter();
  let problemCalls = 0;
  const uninstall = installMainFaultHandlers({
    log: () => { throw new Error('log full'); },
    problem: () => { problemCalls += 1; },
  }, target);
  target.emit('uncaughtException', new Error('original'));
  assert.equal(problemCalls, 1);
  uninstall();
});
