import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseThreadUrl } from '../src/url.js';

test('validates post links before launching Electron', () => {
  assert.deepEqual(
    parseThreadUrl(
      'https://reddit.com/r/test/comments/abc/hello/?sort=new#here',
    ),
    {
      url: 'https://www.reddit.com/r/test/comments/abc/hello/?sort=new',
      postId: 't3_abc',
    },
  );
  for (const url of [
    'https://www.reddit.com/',
    'https://reddit.com.evil.test/comments/abc',
    'https://user@reddit.com/comments/abc',
    'file:///comments/abc',
    '--no-sandbox',
  ]) {
    assert.throws(() => parseThreadUrl(url));
  }
  const cli = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, '../bin/readreddit.js'), 'invalid'],
    { encoding: 'utf8' },
  );
  assert.equal(cli.status, 1);
  assert.equal(cli.stdout, '');
  assert.match(cli.stderr, /Expected a Reddit post URL/);

  const badLevel = spawnSync(
    process.execPath,
    [
      path.join(import.meta.dirname, '../bin/readreddit.js'),
      '--comments-level=many',
      'https://www.reddit.com/comments/abc/',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(badLevel.status, 1);
  assert.match(badLevel.stderr, /must be a non-negative integer/);
});

test('reads dynamic threads and reports access errors in headless Chromium', () => {
  const profile = mkdtempSync(path.join(tmpdir(), 'readreddit-test-'));
  const { DISPLAY, ELECTRON_RUN_AS_NODE, WAYLAND_DISPLAY, ...env } =
    process.env;
  const flags =
    process.platform === 'linux'
      ? ['--ozone-platform=headless', '--ozone-override-screen-size=1440,1000']
      : [];
  try {
    const run = spawnSync(
      process.execPath,
      [
        fileURLToPath(import.meta.resolve('electron/cli.js')),
        ...flags,
        `--user-data-dir=${profile}`,
        path.join(import.meta.dirname, 'browser.js'),
      ],
      { encoding: 'utf8', timeout: 240_000, env },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /browser assertions passed/);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
