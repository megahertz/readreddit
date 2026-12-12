import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCliArgs } from '../src/main/cli.js';
import { parsePostUrl } from '../src/main/url.js';

function runCli(...args) {
  return spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, '../bin/readreddit.js'), ...args],
    { encoding: 'utf8' },
  );
}

test('parses post links', () => {
  const origin = 'https://www.reddit.com';
  for (const [input, expected] of [
    [
      'https://reddit.com/r/test/comments/abc/hello/?sort=new#here',
      {
        postId: 't3_abc',
        url: `${origin}/r/test/comments/abc/hello/?sort=new`,
      },
    ],
    [
      'https://old.reddit.com/r/reddit.com/comments/17913/привет/c146/',
      {
        commentId: 't1_c146',
        postId: 't3_17913',
        url: `${origin}/r/reddit.com/comments/17913/%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82/c146/`,
      },
    ],
    [
      'https://redd.it/17913',
      { postId: 't3_17913', url: `${origin}/comments/17913` },
    ],
    [
      'https://www.reddit.com/r/test/s/AbC123',
      { url: `${origin}/r/test/s/AbC123` },
    ],
  ]) {
    assert.deepEqual(
      { commentId: undefined, postId: undefined, ...parsePostUrl(input) },
      { commentId: undefined, postId: undefined, ...expected },
    );
  }
  for (const url of [
    'https://www.reddit.com/',
    'https://reddit.com.evil.test/comments/abc',
    'https://user@reddit.com/comments/abc',
    'file:///comments/abc',
    '--no-sandbox',
  ]) {
    assert.throws(() => parsePostUrl(url));
  }
});

test('selects a browser profile', () => {
  for (const [args, profile] of [
    [['list', 'test'], undefined],
    [['list', 'test', '--login'], 'login'],
    [['list', 'test', '--profile', 'work'], 'work'],
    [['login'], 'login'],
    [['login', '--profile', 'work'], 'work'],
  ]) {
    assert.equal(parseCliArgs(args).profile, profile);
  }
});

test('validates arguments before launching Electron', () => {
  const url = 'https://www.reddit.com/comments/abc/';
  for (const [args, message] of [
    [[], /Usage:/],
    [[url], /Unknown command/],
    [['read'], /Usage:/],
    [['read', 'invalid'], /Expected a Reddit post URL/],
    [['read', url, '--comments-level=many'], /must be a non-negative integer/],
    [['read', url, '--profile=nonexistent-test'], /does not exist/],
    [['read', url, '--sort=top'], /Unknown option '--sort'/],
    [['list', 'test', '--sort=relevance'], /--sort must be one of/],
    [['list', '../test'], /Invalid subreddit name/],
    [['search', 'two', 'words'], /Usage:/],
    [['search', ' '], /must not be empty/],
    [['read', url, '--login', '--profile=x'], /exclude each other/],
    [['login', '--profile=../x'], /--profile must contain only/],
  ]) {
    const { status, stderr, stdout } = runCli(...args);
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, message);
  }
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
