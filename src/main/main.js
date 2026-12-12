import { app, session } from 'electron';
import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { configureSession, login } from './browser.js';
import { readPosts, readThread } from './reader.js';

const options = JSON.parse(process.argv.at(-1));

async function read() {
  const { commentsLevel, list, showBrowser, target } = options;
  if (list) {
    return readPosts(list, { showBrowser });
  }
  const thread = await readThread(target, commentsLevel, {
    showBrowser,
  });
  const { commentCount, loadedCommentCount } = thread;
  if (commentCount !== null && loadedCommentCount < commentCount) {
    console.error(
      `readreddit: Loaded ${loadedCommentCount} unique comments with --comments-level ${commentsLevel}. The post counter reports ${commentCount}.`,
    );
  }
  return thread;
}

async function lockProfile() {
  if (app.requestSingleInstanceLock()) {
    return;
  }
  console.error(
    'readreddit: Waiting for another readreddit that uses the same profile.',
  );
  do {
    await sleep(1000);
  } while (!app.requestSingleInstanceLock());
}

async function main() {
  await app.whenReady();
  configureSession(session.defaultSession);
  if (options.login) {
    await login(session.defaultSession);
    return;
  }
  const result = await read();
  await writeFile(options.output, `${JSON.stringify(result, null, 2)}\n`);
  // Keep the cookies refreshed by Reddit in a permanent profile
  await session.defaultSession.cookies.flushStore();
}

if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
}
if (process.platform === 'darwin' && !options.login && !options.showBrowser) {
  app.setActivationPolicy('prohibited');
}
// Without a listener Electron quits between pages, when no window is open
app.on('window-all-closed', () => {});

// Electron opens the profile on `ready`, which waits for this module to load
await lockProfile();

// Awaiting main here would deadlock: `ready` fires only after this module loads
main().then(
  () => app.exit(),
  (error) => {
    console.error(`readreddit: ${error.message}`);
    app.exit(1);
  },
);
