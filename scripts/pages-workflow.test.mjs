// node --test scripts/pages-workflow.test.mjs
//
// Runs the script of the Pages workflow's check step (.github/workflows/pages.yml)
// in a throwaway folder, with a stub `gh` on the PATH that answers for the
// latest release: nothing here asks the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const workflow = readFileSync(fileURLToPath(new URL('../.github/workflows/pages.yml', import.meta.url)), 'utf8');
const tmp = mkdtempSync(path.join(tmpdir(), 'pages-workflow-test-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

/** The `run: |` script of the step with this id, without its indentation. */
function stepScript(id) {
  const lines = workflow.split('\n');
  const start = lines.findIndex((line) => line.trim() === `id: ${id}`);
  assert.notEqual(start, -1, `no step with id ${id}`);
  const run = lines.findIndex((line, i) => i > start && /^\s+run: \|$/.test(line));
  const indent = lines[run].indexOf('run:') + 2;
  const body = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== '' && line.search(/\S/) < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

const bin = path.join(tmp, 'bin');
mkdirSync(bin);
writeFileSync(
  path.join(bin, 'gh'),
  `#!/bin/sh
case "$*" in
  "api "*) exit 0 ;;
  *"--json tagName"*) [ -n "$STUB_TAG" ] || exit 1; echo "$STUB_TAG" ;;
  *"--json assets"*) printf '%s\\n' index.json report.json rocketbox-threejs-thumbs.zip rocketbox-threejs-animations.zip rocketbox-threejs-mid.zip ;;
  *) echo "unexpected: gh $*" >&2; exit 2 ;;
esac
`,
);
chmodSync(path.join(bin, 'gh'), 0o755);

/** The check step in a checkout whose package.json says `version`, with `tag` as the latest release. */
function check(version, tag) {
  const dir = mkdtempSync(path.join(tmp, 'run-'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
  writeFileSync(path.join(dir, 'step.sh'), stepScript('check'));
  for (const file of ['output', 'summary']) writeFileSync(path.join(dir, file), '');
  const run = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', 'step.sh'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_OUTPUT: path.join(dir, 'output'),
      GITHUB_STEP_SUMMARY: path.join(dir, 'summary'),
      DEMO_LEVELS: 'mid',
      STUB_TAG: tag,
    },
  });
  const output = readFileSync(path.join(dir, 'output'), 'utf8').trim().split('\n');
  return { code: run.status, out: run.stdout + run.stderr, deploy: output.at(-1) === 'deploy=true', output, summary: readFileSync(path.join(dir, 'summary'), 'utf8') };
}

test('the site deploys when the latest release is the version of package.json', () => {
  const run = check('0.3.1', 'v0.3.1');
  assert.equal(run.code, 0, run.out);
  assert.deepEqual(run.output, ['deploy=false', 'tag=v0.3.1', 'deploy=true']);
});

test('nothing is deployed while package.json is ahead of the latest release', () => {
  for (const [version, tag] of [['0.3.1', 'v0.3.0'], ['0.10.0', 'v0.9.2'], ['1.0.0', 'v0.10.0']]) {
    const run = check(version, tag);
    assert.equal(run.code, 0, run.out);
    assert.deepEqual(run.output, ['deploy=false'], `${version} on ${tag}`);
    assert.match(run.out, new RegExp(`::notice::package\\.json says ${version.replaceAll('.', '\\.')}, the latest release is ${tag.replaceAll('.', '\\.')}`));
    assert.match(run.summary, new RegExp(`Not deployed: package\\.json says ${version.replaceAll('.', '\\.')}`));
  }
});

test('a release that is newer than package.json still deploys: a run on an older commit', () => {
  const run = check('0.9.2', 'v0.10.0');
  assert.equal(run.code, 0, run.out);
  assert.equal(run.deploy, true);
});

test('without a release nothing is deployed, as before', () => {
  const run = check('0.3.1', '');
  assert.equal(run.code, 0, run.out);
  assert.deepEqual(run.output, ['deploy=false']);
  assert.match(run.out, /No published release yet/);
});

test('the check job checks out package.json before it reads it', () => {
  const job = workflow.slice(workflow.indexOf('\n  check:'), workflow.indexOf('\n  build:'));
  // In this order: the checkout at a full commit, its sparse path, then the step that reads the file.
  const checkout = job.search(/uses: actions\/checkout@[0-9a-f]{40}/);
  const sparse = job.indexOf('sparse-checkout: package.json\n');
  const check = job.indexOf('id: check');
  assert.ok(checkout !== -1 && checkout < sparse && sparse < check, 'no sparse checkout of package.json before the check step');
});
