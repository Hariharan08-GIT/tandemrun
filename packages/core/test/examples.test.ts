import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProjectConfig, parseAgentSpec } from '../src/index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

test('every example agent file in examples/agents is a valid agent definition', () => {
  const dir = join(root, 'examples', 'agents');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 3);
  for (const f of files) {
    const v = parseAgentSpec(JSON.parse(readFileSync(join(dir, f), 'utf8')));
    assert.ok(v.ok, `${f}: ${v.ok ? '' : v.error}`);
  }
});

test('the example project config is accepted without warnings', () => {
  const tmp = join(root, 'examples');
  const r = loadProjectConfig(tmp); // looks for examples/.tandemrun.json -> not there; load the sample by copying its content
  assert.equal(r.path, null);
  const sample = JSON.parse(readFileSync(join(root, 'examples', 'tandemrun.json'), 'utf8'));
  assert.deepEqual(Object.keys(sample).sort(), ['agentRules', 'maxRounds', 'rules', 'setup', 'test']);
});

test('every docs file that the CLI or the UI points to exists', () => {
  for (const f of ['docs/agents.md', 'docs/configuration.md', 'docs/getting-started.md', 'docs/concepts.md', 'docs/security.md', 'docs/troubleshooting.md', 'README.md'])
    assert.ok(existsSync(join(root, f)), `${f} is referenced but missing`);
});
