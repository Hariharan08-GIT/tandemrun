// Builds the publishable npm package into build/package.
//   node scripts/build-package.mjs            full build (compiles the web UI too)
//   node scripts/build-package.mjs --skip-web reuse an existing packages/web/.next
// The result is what `npm publish build/package` uploads: one bundled CLI file
// (engine + daemon included), the prebuilt web interface, and the docs people see on npm.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'build', 'package');
const repo = 'radheshpai87/tandemrun';
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const webPkg = JSON.parse(readFileSync(join(root, 'packages', 'web', 'package.json'), 'utf8'));

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'dist'), { recursive: true });

// 1. The CLI, bundled with the engine and daemon. Node built-ins (node:sqlite, ...) stay external.
await build({
  entryPoints: [join(root, 'packages/cli/src/index.ts')],
  outfile: join(out, 'dist', 'tandemrun.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node24',
  legalComments: 'none', logLevel: 'warning',
});

// 2. The web interface, prebuilt, so first start needs no compiling.
if (!process.argv.includes('--skip-web')) {
  const b = spawnSync('npm', ['run', 'build', '-w', '@tandemrun/web'], { cwd: root, stdio: 'inherit' });
  if (b.status !== 0) { console.error('web build failed'); process.exit(1); }
}
const next = join(root, 'packages', 'web', '.next');
if (!existsSync(join(next, 'BUILD_ID'))) { console.error('packages/web/.next is missing, run without --skip-web'); process.exit(1); }
const web = join(out, 'web');
mkdirSync(web, { recursive: true });
cpSync(next, join(web, '.next'), { recursive: true, filter: (p) => !p.includes(`${join('.next', 'cache')}`) && !p.includes('route-cache') && !p.endsWith('.next/dev') });
if (existsSync(join(root, 'packages', 'web', 'public'))) cpSync(join(root, 'packages', 'web', 'public'), join(web, 'public'), { recursive: true });
// Next records the build machine's absolute paths; they are not needed to run, so do not ship them.
for (const f of ['required-server-files.json', 'required-server-files.js']) {
  const file = join(web, '.next', f);
  if (existsSync(file)) writeFileSync(file, readFileSync(file, 'utf8').split(root).join('/tandemrun'));
}
writeFileSync(join(web, 'package.json'), JSON.stringify({ name: '@tandemrun/web', private: true, type: 'module' }, null, 2) + '\n');
writeFileSync(join(web, 'next.config.mjs'), "export default { reactStrictMode: true, devIndicators: false };\n");

// 3. package.json for the published package.
const pkg = {
  name: 'tandemrun',
  version: rootPkg.version,
  description: 'Tandemrun: one prompt, a team of coding agents. A head agent plans, assigns and checks work across Claude Code, Codex and AGY.',
  type: 'module',
  bin: { tandemrun: 'dist/tandemrun.mjs' },
  engines: rootPkg.engines,
  license: rootPkg.license,
  author: rootPkg.author,
  repository: rootPkg.repository,
  homepage: rootPkg.homepage,
  bugs: rootPkg.bugs,
  keywords: rootPkg.keywords,
  dependencies: { next: webPkg.dependencies.next, react: webPkg.dependencies.react, 'react-dom': webPkg.dependencies['react-dom'] },
};
writeFileSync(join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

// 4. README (links made absolute, since npm does not serve the repo's files), licence, changelog.
const base = `https://github.com/${repo}/blob/main/`, raw = `https://raw.githubusercontent.com/${repo}/main/`;
const abs = (path, isImage) => `${isImage ? raw : base}${path.replace(/^\.\//, '')}`;
const readme = readFileSync(join(root, 'README.md'), 'utf8')
  .replace(/(src|href)="(?!https?:|#|mailto:)([^"]+)"/g, (_m, attr, p) => `${attr}="${abs(p, attr === 'src' || /\.(png|svg|jpe?g|gif)$/.test(p))}"`)
  .replace(/(!?)\]\((?!https?:|#|mailto:)([^)\s]+)\)/g, (_m, bang, p) => `${bang}](${abs(p, !!bang || /\.(png|svg|jpe?g|gif)$/.test(p))})`);
writeFileSync(join(out, 'README.md'), readme);
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
cpSync(join(root, 'CHANGELOG.md'), join(out, 'CHANGELOG.md'));

console.log(`built ${pkg.name}@${pkg.version} -> ${out}`);
