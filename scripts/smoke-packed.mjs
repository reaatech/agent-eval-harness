import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = process.env.RUNNER_TEMP ?? path.resolve(root, '..', '.work');
await mkdir(scratch, { recursive: true });
const temporary = await mkdtemp(path.join(scratch, `${path.basename(root)}-packed-`));
const run = (command, args, options = {}) =>
  execFileSync(command, args, { encoding: 'utf8', ...options });
const manifests = [];
for (const entry of await readdir(path.join(root, 'packages'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = path.join(root, 'packages', entry.name, 'package.json');
  try {
    const pkg = JSON.parse(await readFile(file, 'utf8'));
    if (!pkg.private) manifests.push(pkg);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
manifests.sort((a, b) => a.name.localeCompare(b.name));
const packages = manifests.map((pkg) => pkg.name);
const runtimePackages = manifests
  .filter(
    (pkg) =>
      !pkg.bin &&
      !pkg.name.endsWith('-mcp-server') &&
      pkg.name !== '@reaatech/prompt-version-control-server',
  )
  .map((pkg) => pkg.name);

try {
  for (const name of packages) {
    run('pnpm', ['--filter', name, 'pack', '--pack-destination', temporary], {
      cwd: root,
      stdio: 'inherit',
    });
  }
  const archives = (await readdir(temporary))
    .filter((file) => file.endsWith('.tgz'))
    .map((file) => path.join(temporary, file));
  assert.equal(archives.length, packages.length);

  const consumer = path.join(temporary, 'consumer');
  await mkdir(consumer);
  await writeFile(
    path.join(consumer, 'package.json'),
    JSON.stringify({ private: true, type: 'module' }),
  );
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...archives], {
    cwd: consumer,
    stdio: 'inherit',
  });

  for (const pkg of manifests) {
    const directory = path.join(consumer, 'node_modules', ...pkg.name.split('/'));
    for (const field of ['main', 'module', 'types']) {
      if (pkg[field]) await access(path.join(directory, pkg[field]));
    }
    for (const binary of Object.values(pkg.bin ?? {})) {
      await access(path.join(directory, binary));
    }
  }

  await writeFile(
    path.join(consumer, 'esm.mjs'),
    `import assert from 'node:assert/strict';
const names = ${JSON.stringify(runtimePackages)};
const modules = await Promise.all(names.map((name) => import(name)));
assert.equal(modules.length, ${runtimePackages.length});
for (const module of modules) assert.equal(Object.keys(module).length > 0, true);
console.log('ESM imports ok');
`,
  );
  run('node', ['esm.mjs'], { cwd: consumer, stdio: 'inherit' });

  await writeFile(
    path.join(consumer, 'cjs.cjs'),
    `const assert = require('node:assert/strict');
const names = ${JSON.stringify(runtimePackages)};
const modules = names.map((name) => require(name));
assert.equal(modules.length, ${runtimePackages.length});
for (const module of modules) assert.equal(Object.keys(module).length > 0, true);
console.log('CJS imports ok');
`,
  );
  run('node', ['cjs.cjs'], { cwd: consumer, stdio: 'inherit' });

  const typePackages = manifests.filter((pkg) => pkg.types).map((pkg) => pkg.name);
  const typeImports = typePackages
    .map(
      (name, index) =>
        `import type * as Package${index} from ${JSON.stringify(name)};\nexport type Package${index}Exports = keyof typeof Package${index};`,
    )
    .join('\n');
  const typesFile = path.join(consumer, 'types.ts');
  await writeFile(typesFile, `${typeImports}\n`);
  run(
    'pnpm',
    [
      'exec',
      'tsc',
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'nodenext',
      '--moduleResolution',
      'nodenext',
      '--target',
      'es2022',
      typesFile,
    ],
    { cwd: root, stdio: 'inherit' },
  );

  for (const pkg of manifests) {
    if (!pkg.bin || pkg.name.includes('mcp')) continue;
    const directory = path.join(consumer, 'node_modules', ...pkg.name.split('/'));
    for (const binary of Object.values(pkg.bin)) {
      const result = spawnSync(process.execPath, [path.join(directory, binary), '--help'], {
        encoding: 'utf8',
        timeout: 10_000,
      });
      assert.equal(result.status, 0, `${pkg.name}: ${result.stdout}${result.stderr}`);
    }
  }
  console.log(`Verified ${packages.length} packed packages.`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
