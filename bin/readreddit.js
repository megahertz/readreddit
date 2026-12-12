#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgs, USAGE } from '../src/main/cli.js';

// The same directory as app.getPath('userData') in Electron
function getAppDir() {
  const { APPDATA, XDG_CONFIG_HOME } = process.env;
  const home = homedir();
  const appData = {
    darwin: path.join(home, 'Library', 'Application Support'),
    win32: APPDATA || path.join(home, 'AppData', 'Roaming'),
  };
  return path.join(
    appData[process.platform] ??
      (XDG_CONFIG_HOME || path.join(home, '.config')),
    'readreddit',
  );
}

async function runElectron(profileDir, options) {
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
  const isHeadless =
    process.platform === 'linux' && !options.login && !options.showBrowser;
  const headlessFlags = isHeadless
    ? ['--ozone-platform=headless', '--ozone-override-screen-size=1440,1000']
    : [];
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve('electron/cli.js')),
      ...headlessFlags,
      `--user-data-dir=${profileDir}`,
      path.resolve(import.meta.dirname, '..'),
      JSON.stringify(options),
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
  const { help, profile, ...options } = parseCliArgs(process.argv.slice(2));
  if (help) {
    console.info(USAGE);
    return;
  }
  const savedDir = profile && path.join(getAppDir(), 'profiles', profile);
  if (options.login) {
    // The profile gives access to the account
    await mkdir(savedDir, { mode: 0o700, recursive: true });
  } else if (savedDir && !existsSync(savedDir)) {
    throw new Error(
      `Profile "${profile}" does not exist, create it with: login --profile ${profile}`,
    );
  }

  const tempRoot = path.join(tmpdir(), 'readreddit', 'profiles');
  await mkdir(tempRoot, { recursive: true });
  const tempDir = await mkdtemp(path.join(tempRoot, 'temp-'));
  const output = path.join(tempDir, 'output.json');
  try {
    process.exitCode = await runElectron(savedDir ?? tempDir, {
      ...options,
      output,
    });
    if (process.exitCode === 0 && !options.login) {
      process.stdout.write(await readFile(output));
    }
  } finally {
    await rm(tempDir, { force: true, maxRetries: 3, recursive: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`readreddit: ${error.message}`);
  process.exitCode = 1;
}
