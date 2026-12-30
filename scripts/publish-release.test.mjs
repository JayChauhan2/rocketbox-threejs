// node --test scripts/publish-release.test.mjs
//
// Runs scripts/publish-release.sh --dry-run in a throwaway repository with a
// local bare repository as origin and a stub `gh` on the PATH: nothing here
// asks the network, and nothing can create a release.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(path.join(tmpdir(), 'publish-release-test-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

// The stub answers every call the way GitHub does for a release that does not exist.
const bin = path.join(tmp, 'bin');
mkdirSync(bin);
writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho "release not found" >&2\nexit 1\n');
chmodSync(path.join(bin, 'gh'), 0o755);

const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];

function git(cwd, ...args) {
  const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8' });
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

const CHANGELOG = `# Changelog

## [Unreleased]

## [1.2.3] - 2026-12-13

### Fixed

- Something.

[Unreleased]: https://github.com/o/r/compare/v1.2.3...HEAD
[1.2.3]: https://github.com/o/r/releases/tag/v1.2.3
`;

/**
 * A repository at 1.2.3 on main, pushed to its origin, with a packaged release
 * of two avatars in out/ (ignored by git, as in the real one). `edit` changes
 * index.json, report.json and the catalogue before they are written.
 */
function fixture(edit = () => {}) {
  const root = mkdtempSync(path.join(tmp, 'repo-'));
  const write = (file, content) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
  };
  mkdirSync(path.join(root, 'scripts'));
  for (const name of ['publish-release.sh', 'check-release.mjs']) copyFileSync(path.join(here, name), path.join(root, 'scripts', name));
  write('.gitignore', 'out/\n');
  write('package.json', { name: 'rocketbox-threejs-repo', version: '1.2.3', workspaces: ['src'] });
  write('src/package.json', { name: 'rocketbox-threejs', version: '1.2.3' });
  write('package-lock.json', {
    name: 'rocketbox-threejs-repo',
    version: '1.2.3',
    lockfileVersion: 3,
    packages: { '': { name: 'rocketbox-threejs-repo', version: '1.2.3' }, src: { name: 'rocketbox-threejs', version: '1.2.3' } },
  });
  write('CHANGELOG.md', CHANGELOG);

  const ids = ['Female_Adult_01', 'Male_Adult_01'];
  const data = {
    catalogue: { count: ids.length, avatars: ids.map((id) => ({ id })) },
    report: { avatars: ids.map((name) => ({ name, lods: { mid: { bytes: 10 } } })), failed: [] },
    index: {
      version: '1.2.3',
      levels: { mid: {} },
      archives: {},
      animations: { archive: 'rocketbox-threejs-animations.zip', clips: ['idle'], files: [{ file: 'rocketbox-anims-female.glb' }] },
      avatars: ids.map((id) => ({ id, levels: { mid: { bytes: 10 } } })),
    },
  };
  edit(data);
  for (const part of ['mid', 'thumbs', 'animations']) {
    const file = `rocketbox-threejs-${part}.zip`;
    const bytes = Buffer.from(`not a real zip: ${part}`);
    write(`out/release/${file}`, bytes.toString());
    data.index.archives[part] = { file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), entries: data.index.avatars.length };
  }
  write('pipeline/avatars.json', data.catalogue);
  write('out/report.json', data.report);
  write('out/release/index.json', data.index);

  const origin = `${root}-origin.git`;
  git(tmp, 'init', '--quiet', '--bare', '--initial-branch', 'main', origin);
  git(root, 'init', '--quiet', '--initial-branch', 'main');
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', 'Release 1.2.3');
  git(root, 'remote', 'add', 'origin', origin);
  git(root, 'push', '--quiet', 'origin', 'main');
  return root;
}

/** The dry run in `root`: never anything else. */
function dryRun(root, ...options) {
  const run = spawnSync('bash', [path.join(root, 'scripts', 'publish-release.sh'), '--dry-run', '--repo', 'o/r', ...options], { cwd: root, env, encoding: 'utf8' });
  return { code: run.status, out: run.stdout + run.stderr };
}

test('a complete release on main, pushed, passes the dry run', () => {
  const { code, out } = dryRun(fixture());
  assert.equal(code, 0, out);
  assert.match(out, /Release v1\.2\.3 \(o\/r\)/);
  assert.match(out, /Dry run: nothing created\.\n$/);
  assert.doesNotMatch(out, /FAIL/);
});

test('a release branch that is pushed but not merged is refused: the tag would never reach main', () => {
  const root = fixture();
  git(root, 'switch', '--quiet', '-c', 'release-1.2.3');
  writeFileSync(path.join(root, 'CHANGELOG.md'), CHANGELOG.replace('Something.', 'Something else.'));
  git(root, 'commit', '--quiet', '-am', 'Reword the changelog');
  git(root, 'push', '--quiet', 'origin', 'release-1.2.3');
  const { code, out } = dryRun(root);
  assert.equal(code, 1, out);
  assert.match(out, /FAIL {2}HEAD [0-9a-f]{40} is not on origin\/main: merge the release pull request, then release from main/);
  assert.match(out, /Dry run: nothing created\. Fix the 1 failed check\(s\) first\./);
});

test('a commit on main that was not pushed is refused', () => {
  const root = fixture();
  writeFileSync(path.join(root, 'CHANGELOG.md'), CHANGELOG.replace('Something.', 'Something else.'));
  git(root, 'commit', '--quiet', '-am', 'Reword the changelog');
  const { code, out } = dryRun(root);
  assert.equal(code, 1, out);
  assert.match(out, /FAIL {2}HEAD [0-9a-f]{40} is not on origin\/main/);
});

test('another branch at a commit that is on origin/main passes, with a warning', () => {
  const root = fixture();
  git(root, 'switch', '--quiet', '-c', 'elsewhere');
  const { code, out } = dryRun(root);
  assert.equal(code, 0, out);
  assert.match(out, /warn {2}on elsewhere, not main/);
  assert.match(out, /ok {4}HEAD [0-9a-f]+ is on origin\/main/);
});

test('an origin that cannot be fetched is a failure, not a pass on what was fetched before', () => {
  const root = fixture();
  rmSync(`${root}-origin.git`, { recursive: true });
  const { code, out } = dryRun(root);
  assert.equal(code, 1, out);
  assert.match(out, /FAIL {2}could not fetch origin/);
});

test('uncommitted changes to a tracked file stop the release; an untracked file does not', () => {
  const root = fixture();
  writeFileSync(path.join(root, 'notes.txt'), 'untracked\n');
  assert.equal(dryRun(root).code, 0);
  writeFileSync(path.join(root, 'package.json'), readFileSync(path.join(root, 'package.json'), 'utf8') + '\n');
  const { code, out } = dryRun(root);
  assert.equal(code, 1, out);
  assert.match(out, /FAIL {2}uncommitted changes: package\.json/);
});

test('failed avatars stop the release unless --allow-partial', () => {
  const root = fixture((data) => {
    data.report.failed = [{ name: 'Male_Child_01', error: 'Blender' }];
  });
  const refused = dryRun(root);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /FAIL {2}report\.json lists 1 failed avatars: Male_Child_01 \(rebuild them, or pass --allow-partial\)/);
  const allowed = dryRun(root, '--allow-partial');
  assert.equal(allowed.code, 0, allowed.out);
  assert.match(allowed.out, /warn {2}report\.json lists 1 failed avatars: Male_Child_01/);
  assert.match(allowed.out, /--allow-partial: this release may lack avatars/);
});

test('a build of part of the catalogue stops the release unless --allow-partial', () => {
  // index.json and report.json agree with each other, as after `package.mjs --allow-partial`.
  const root = fixture((data) => {
    data.catalogue.avatars.push({ id: 'Male_Child_01' });
    data.index.avatars.push({ id: 'Stranger_01', levels: { mid: { bytes: 10 } } });
    data.report.avatars.push({ name: 'Stranger_01', lods: { mid: { bytes: 10 } } });
  });
  const refused = dryRun(root);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /FAIL {2}index\.json has 3 avatars, pipeline\/avatars\.json 3; not in the release: Male_Child_01; not in the catalogue: Stranger_01/);
  const allowed = dryRun(root, '--allow-partial');
  assert.equal(allowed.code, 0, allowed.out);
  assert.match(allowed.out, /warn {2}index\.json has 3 avatars, pipeline\/avatars\.json 3; not in the release: Male_Child_01/);
});

test('the whole catalogue in the release is said so', () => {
  const { code, out } = dryRun(fixture());
  assert.equal(code, 0, out);
  assert.match(out, /ok {4}2 avatars, the same as pipeline\/avatars\.json/);
  assert.doesNotMatch(out, /--allow-partial/);
});

test('--help prints the whole header, and an unknown option is exit code 2', () => {
  const script = path.join(here, 'publish-release.sh');
  const help = spawnSync('bash', [script, '--help'], { env, encoding: 'utf8' });
  assert.equal(help.status, 0);
  const header = readFileSync(script, 'utf8').split('\n').slice(1);
  const comment = header.slice(0, header.findIndex((line) => !line.startsWith('#'))).map((line) => line.replace(/^# ?/, ''));
  assert.equal(help.stdout, comment.join('\n') + '\n');
  assert.match(help.stdout, /CONTRIBUTING\.md/);
  assert.equal(spawnSync('bash', [script, '--publish-now'], { env, encoding: 'utf8' }).status, 2);
});
