// AuditFleet — engine tests (Node). Run: node --test tests/
// Verifies the analyzers + orchestrator end-to-end on the bundled samples.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const acorn = require('../vendor/acorn.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const { parseJS, analyzeJS } = await import('../analyzers/js-ast.js');
const { parsePython, analyzePython } = await import('../analyzers/python.js');
const { analyzeGeneric } = await import('../analyzers/generic.js');
const { audit } = await import('../agents/orchestrator.js');
const { gradeFor, dedupe } = await import('../agents/synthesizer.js');

const vulnJs = readFileSync(join(root, 'samples/vulnerable.js'), 'utf8');
const vulnPy = readFileSync(join(root, 'samples/vulnerable.py'), 'utf8');
const cleanJs = readFileSync(join(root, 'samples/clean.js'), 'utf8');

test('Acorn parses the JS sample and finds eval/innerHTML/nested loops', () => {
  const facts = parseJS(acorn, vulnJs, 'vulnerable.js');
  assert.equal(facts.ok, true);
  const calls = facts.calls.map((c) => c.name);
  assert.ok(calls.includes('eval'), 'eval call found');
  assert.ok(facts.assignments.some((a) => a.target.endsWith('.innerHTML')), 'innerHTML assignment found');
  assert.ok(facts.loops.some((l) => l.depth >= 3), 'triple-nested loop found');
  assert.ok(facts.functions.length >= 3, 'functions found');
});

test('JS analysis flags eval, innerHTML, secrets, deep nesting, loose ==', () => {
  const facts = parseJS(acorn, vulnJs, 'vulnerable.js');
  const { findings } = analyzeJS(facts, vulnJs, 'vulnerable.js');
  const rules = new Set(findings.map((f) => f.rule));
  for (const r of ['js-eval', 'js-inner-html', 'js-deep-nesting', 'js-loose-eq']) {
    assert.ok(rules.has(r), `expected rule ${r}, got ${[...rules].join(', ')}`);
  }
});

test('Generic analysis flags the AWS key and hardcoded password', () => {
  const { findings } = analyzeGeneric(vulnJs, 'vulnerable.js');
  const rules = new Set(findings.map((f) => f.rule));
  assert.ok(rules.has('aws-access-key'));
  assert.ok(rules.has('assigned-secret'));
});

test('Python analysis flags mutable default, eval, os.system, bare except, md5', () => {
  const facts = parsePython(vulnPy, 'vulnerable.py');
  const { findings } = analyzePython(vulnPy, 'vulnerable.py', facts);
  const rules = new Set(findings.map((f) => f.rule));
  for (const r of ['py-mutable-default', 'py-eval', 'py-os-system', 'py-bare-except', 'py-weak-hash']) {
    assert.ok(rules.has(r), `expected rule ${r}, got ${[...rules].join(', ')}`);
  }
});

test('Clean JS earns an A with zero findings', async () => {
  const result = await audit([{ name: 'clean.js', code: cleanJs }], { acorn });
  assert.equal(result.verdict.totalFindings, 0);
  assert.equal(result.verdict.grade, 'A+');
});

test('Full audit of the vulnerable samples produces a bad grade and all agents report', async () => {
  const result = await audit([
    { name: 'vulnerable.js', code: vulnJs },
    { name: 'vulnerable.py', code: vulnPy },
  ], { acorn });
  assert.ok(result.verdict.totalFindings >= 15, `expected >=15 findings, got ${result.verdict.totalFindings}`);
  assert.ok(['D', 'F'].includes(result.verdict.grade), `expected D/F grade, got ${result.verdict.grade}`);
  assert.ok(result.verdict.bySeverity.critical >= 2, 'at least 2 critical findings');
  const agents = new Set(result.stats.agentResults.map((r) => r.agent));
  for (const a of ['sentinel', 'bughunter', 'perf', 'docsmith']) assert.ok(agents.has(a), `agent ${a} ran`);
  assert.ok(result.stats.agentResults.every((r) => r.ok), 'no agent failed');
  assert.ok(result.trace.length > 10, 'trace recorded');
  assert.ok(result.verdict.topFixes.length > 0, 'top fixes produced');
});

test('Grading boundaries are sane', () => {
  assert.equal(gradeFor(0).grade, 'A+');
  assert.equal(gradeFor(10).grade, 'A');
  assert.equal(gradeFor(25).grade, 'B');
  assert.equal(gradeFor(50).grade, 'C');
  assert.equal(gradeFor(80).grade, 'D');
  assert.equal(gradeFor(81).grade, 'F');
});

test('Dedupe collapses identical rule/file/line findings', () => {
  const f = { rule: 'x', file: 'a.js', line: 1 };
  assert.equal(dedupe([f, { ...f }, { ...f, line: 2 }]).length, 2);
});

test('Orchestrator caps input: 25 files in, at most 20 analyzed', async () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ name: `f${i}.js`, code: 'const x = 1;\n' }));
  const result = await audit(many, { acorn });
  assert.ok(result.stats.files <= 20);
});

test('A file that fails to parse still yields a report (failure isolation)', async () => {
  const result = await audit([{ name: 'broken.js', code: 'const x = {{{;' }], { acorn });
  assert.ok(result.verdict.totalFindings >= 1, 'parse error reported as a finding');
  assert.ok(result.stats.agentResults.every((r) => r.ok), 'agents still completed');
});
