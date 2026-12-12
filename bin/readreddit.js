#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseThreadUrl } from '../src/url.js';

const USAGE = `Usage: readreddit [--comments-level <number>] <reddit-post-url>

  --comments-level  How many times in a row to load more comments (default: 0)`;

async function runElectron(profile, commentsLevel, url) {
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
  const headlessFlags =
    process.platform === 'linux'
      ? ['--ozone-platform=headless', '--ozone-override-screen-size=1440,1000']
      : [];
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve('electron/cli.js')),
      ...headlessFlags,
      `--user-data-dir=${profile}`,
      path.resolve(import.meta.dirname, '..'),
      commentsLevel,
      url,
    ],
    // stdout is reserved for the resulting JSON
    { env, stdio: ['ignore', 2, 2], windowsHide: true },
  );

  function stop() {
    child.kill();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const [code] = await once(child, 'close');
    return code ?? 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'comments-level': { default: '0', type: 'string' },
      'help': { short: 'h', type: 'boolean' },
    },
  });
  if (values.help) {
    console.info(USAGE);
    return;
  }
  if (positionals.length !== 1) {
    throw new Error(USAGE);
  }
  const commentsLevel = values['comments-level'];
  if (!/^\d+$/.test(commentsLevel)) {
    throw new Error('--comments-level must be a non-negative integer');
  }

  const { url } = parseThreadUrl(positionals[0]);
  const profile = await mkdtemp(path.join(tmpdir(), 'readreddit-'));
  try {
    process.exitCode = await runElectron(profile, commentsLevel, url);
    if (process.exitCode === 0) {
      process.stdout.write(await readFile(path.join(profile, 'thread.json')));
    }
  } finally {
    await rm(profile, { force: true, maxRetries: 3, recursive: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`readreddit: ${error.message}`);
  process.exitCode = 1;
}
