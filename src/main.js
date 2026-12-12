import { app } from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readThread } from './reader.js';
import { parseThreadUrl } from './url.js';

async function main() {
  await app.whenReady();
  const [commentsLevel, url] = process.argv.slice(-2);
  const thread = await readThread(parseThreadUrl(url), Number(commentsLevel));
  const { commentCount, loadedCommentCount } = thread;
  if (commentCount !== null && loadedCommentCount < commentCount) {
    console.error(
      `readreddit: Loaded ${loadedCommentCount} unique comments with --comments-level ${commentsLevel}. The post counter reports ${commentCount}.`,
    );
  }
  await writeFile(
    path.join(app.getPath('userData'), 'thread.json'),
    `${JSON.stringify(thread, null, 2)}\n`,
  );
}

if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
}
if (process.platform === 'darwin') {
  app.setActivationPolicy('prohibited');
}
// Without a listener Electron quits between pages, when no window is open
app.on('window-all-closed', () => {});

// Top-level await would deadlock: `ready` fires only after this module loads
main().then(
  () => app.exit(),
  (error) => {
    console.error(`readreddit: ${error.message}`);
    app.exit(1);
  },
);
