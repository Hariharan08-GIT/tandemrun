import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configDir, dataDir } from '../src/config.ts';

test('an existing folder from the old name (foundry) is moved to musterd once, with its contents', () => {
  const root = mkdtempSync(join(tmpdir(), 'musterd-legacy-'));
  const saved = { c: process.env.XDG_CONFIG_HOME, d: process.env.XDG_DATA_HOME, h: process.env.MUSTERD_HOME, a: process.env.MUSTERD_DATA };
  delete process.env.MUSTERD_HOME; delete process.env.MUSTERD_DATA;
  process.env.XDG_CONFIG_HOME = join(root, 'cfg'); process.env.XDG_DATA_HOME = join(root, 'data');
  try {
    mkdirSync(join(root, 'data', 'foundry', 'calibration'), { recursive: true });
    writeFileSync(join(root, 'data', 'foundry', 'calibration', 'x.json'), '{"keep":true}');
    const d = dataDir();
    assert.equal(d, join(root, 'data', 'musterd'));
    assert.equal(readFileSync(join(d, 'calibration', 'x.json'), 'utf8'), '{"keep":true}');
    assert.equal(existsSync(join(root, 'data', 'foundry')), false);
    // nothing to move: the new folder is simply the answer, and an existing new folder is never overwritten
    assert.equal(configDir(), join(root, 'cfg', 'musterd'));
    mkdirSync(join(root, 'cfg', 'foundry'), { recursive: true });
    mkdirSync(join(root, 'cfg', 'musterd'), { recursive: true });
    assert.equal(configDir(), join(root, 'cfg', 'musterd'));
    assert.equal(existsSync(join(root, 'cfg', 'foundry')), true);
  } finally {
    for (const [k, v] of [['XDG_CONFIG_HOME', saved.c], ['XDG_DATA_HOME', saved.d], ['MUSTERD_HOME', saved.h], ['MUSTERD_DATA', saved.a]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
