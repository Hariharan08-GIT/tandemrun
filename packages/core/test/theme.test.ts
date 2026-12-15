import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULTS, THEMES, isTrusted, isValidTheme, readOmarchyTheme, resolveTheme, validateConfigPatch } from '../src/index.ts';

process.env.TANDEMRUN_HOME = mkdtempSync(join(tmpdir(), 'fth-'));

test('themes: named themes, custom colours and the terminal palette resolve; nonsense falls back to the default', () => {
  assert.equal(resolveTheme('ember').accent, '#ff8a3d');
  assert.equal(resolveTheme('#12ab9f').accent, '#12ab9f');
  assert.equal(resolveTheme('terminal').ansi, true);
  assert.equal(resolveTheme('system').ansi, true, 'in a terminal, "system" means the terminal');
  assert.equal(resolveTheme('nope').name, 'tandem');
  assert.equal(resolveTheme('omarchy', null).name, 'tandem', 'omarchy without an Omarchy theme falls back');
  for (const t of Object.values(THEMES)) assert.ok(t.label && t.blurb && t.accent);
});

test('themes: only known names and #rrggbb are accepted by the config', () => {
  for (const ok of ['', 'tandem', 'terminal', 'system', 'omarchy', '#ABCDEF']) assert.ok(isValidTheme(ok), ok);
  for (const bad of ['red', '#fff', '#12345g', 'javascript:alert(1)', '#1234567']) assert.ok(!isValidTheme(bad), bad);
  assert.equal(validateConfigPatch({ theme: 'ocean' }, DEFAULTS).ok, true);
  assert.equal(validateConfigPatch({ theme: 'ocean; rm -rf' }, DEFAULTS).ok, false);
  assert.equal(validateConfigPatch({ trusted: ['relative/path'] }, DEFAULTS).ok, false);
  assert.equal(validateConfigPatch({ trusted: ['/home/me/project'] }, DEFAULTS).ok, true);
});

test('omarchy: colours are read from the current theme file, and a missing or broken file is ignored', () => {
  const home = mkdtempSync(join(tmpdir(), 'fom-'));
  assert.equal(readOmarchyTheme(home), null);
  const dir = join(home, '.local', 'state', 'omarchy', 'current'); mkdirSync(join(dir, 'theme'), { recursive: true });
  writeFileSync(join(dir, 'theme.name'), 'ethereal\n');
  writeFileSync(join(dir, 'theme', 'colors.toml'), 'mode = "dark"\naccent = "#7d82d9"\nbackground = "#060B1E"\nforeground = "#ffcead"\nmuted = "#6d7db6"\nred = "#ED5B5A"\ngreen = "#92a593"\n');
  const t = readOmarchyTheme(home)!;
  assert.equal(t.name, 'ethereal'); assert.equal(t.accent, '#7d82d9'); assert.equal(t.mode, 'dark'); assert.equal(t.palette.red, '#ED5B5A');
  assert.equal(resolveTheme('omarchy', t).accent, '#7d82d9');
  writeFileSync(join(dir, 'theme', 'colors.toml'), 'accent = "not a colour"\n');
  assert.equal(readOmarchyTheme(home), null);
});

test('trust: folders are trusted with everything inside them, and the check can be switched off', () => {
  const cfg = { ...DEFAULTS, trusted: ['/tmp'], requireTrust: true };
  assert.equal(isTrusted('/tmp', cfg), true);
  assert.equal(isTrusted('/tmp/some/project', cfg), true);
  assert.equal(isTrusted('/tmpfoo', cfg), false, 'a sibling that merely starts with the same letters is not inside it');
  assert.equal(isTrusted('/var', cfg), false);
  assert.equal(isTrusted('/var', { ...cfg, requireTrust: false }), true);
});
