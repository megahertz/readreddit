import { app, BrowserWindow, session } from 'electron';
import { setTimeout as sleep } from 'node:timers/promises';
import { expandComments } from './expand.js';
import { readPage } from './page.js';

const ORIGIN = 'https://www.reddit.com';
const ISOLATED_WORLD_ID = 1001;
const ERR_ABORTED = -3;
const MAX_RETRIES = 2;
const DEFAULT_RATE_LIMIT_SECONDS = 60;
// Reddit allows about 250 requests per 10 minutes
const PAUSE_MS = { max: 4000, min: 2000 };

async function readOnePage(url, postId, settings, browserSession) {
  const win = new BrowserWindow({
    height: 900,
    show: false,
    webPreferences: { backgroundThrottling: false, session: browserSession },
    width: 1280,
  });
  const contents = win.webContents;
  const { promise, reject, resolve } = Promise.withResolvers();
  let generation = 0;
  let timer;

  function fail(message) {
    reject(new Error(message));
  }

  function waitForDocument() {
    clearTimeout(timer);
    timer = setTimeout(
      () => fail('Timed out waiting for Reddit to display the thread.'),
      60_000,
    );
  }

  function checkNavigation(event) {
    if (event.isMainFrame && URL.parse(event.url)?.origin !== ORIGIN) {
      event.preventDefault();
      fail('Reddit redirected outside the public thread.');
    }
  }

  function checkResponse(response) {
    const { resourceType, responseHeaders, statusCode } = response;
    const isPage = resourceType === 'mainFrame';
    const isLoader =
      /^\/svc\/shreddit\/(?:more-comments|post-detail-modules)\//.test(
        new URL(response.url).pathname,
      );
    if (statusCode < 400 || (!isPage && !isLoader)) {
      return;
    }
    const source = isPage ? 'Reddit' : 'Reddit comment loader';
    const error = new Error(`${source} returned HTTP ${statusCode}.`);
    if (statusCode !== 429) {
      reject(error);
      return;
    }

    const seconds =
      Number(responseHeaders['x-ratelimit-reset']?.[0]) ||
      DEFAULT_RATE_LIMIT_SECONDS;
    console.error(
      `readreddit: Reddit rate limit reached, it resets in ${seconds} s.`,
    );
    const rateLimitMs = seconds * 1000;
    if (isPage) {
      reject(Object.assign(error, { rateLimitMs }));
    } else {
      contents
        .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD_ID, [
          { code: `globalThis.rateLimitMs = ${rateLimitMs}` },
        ])
        .catch(reject);
    }
  }

  async function readDocument() {
    clearTimeout(timer);
    const current = generation;
    const code = `(${readPage})(${JSON.stringify(postId)}, ${expandComments}, ${JSON.stringify(settings)})
      .catch((error) => ({ error: error.message }))`;
    try {
      const result = await contents.executeJavaScriptInIsolatedWorld(
        ISOLATED_WORLD_ID,
        [{ code }],
      );
      if (generation !== current || contents.isDestroyed()) {
        return;
      }
      if (result.error) {
        fail(result.error);
      } else {
        resolve(result);
      }
    } catch (error) {
      if (generation === current && !contents.isDestroyed()) {
        reject(error);
      }
    }
  }

  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', checkNavigation);
  contents.on('will-redirect', checkNavigation);
  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) {
      generation += 1;
      waitForDocument();
    }
  });
  contents.on(
    'did-fail-load',
    (_event, errno, description, _url, isMainFrame) => {
      if (isMainFrame && errno !== ERR_ABORTED) {
        fail(`Could not load Reddit: ${description}`);
      }
    },
  );
  contents.on('render-process-gone', (_event, { reason }) =>
    fail(`Renderer exited: ${reason}`),
  );
  contents.on('dom-ready', readDocument);
  browserSession.webRequest.onResponseStarted(
    { urls: [`${ORIGIN}/*`] },
    checkResponse,
  );

  try {
    waitForDocument();
    win.loadURL(url).catch((error) => {
      // Reddit may replace the initial document before it finishes loading
      if (error.code !== 'ERR_ABORTED') {
        reject(error);
      }
    });
    return await promise;
  } finally {
    clearTimeout(timer);
    browserSession.webRequest.onResponseStarted(null);
    win.destroy();
  }
}

function pause({ max, min }) {
  return sleep(min + Math.random() * (max - min));
}

async function readPageWithRetries(url, postId, settings, browserSession) {
  for (let retries = 0; ; retries += 1) {
    try {
      return await readOnePage(url, postId, settings, browserSession);
    } catch (error) {
      if (!error.rateLimitMs) {
        throw error;
      }
      if (retries === settings.maxRetries) {
        return { error, isRateLimited: true, links: [], records: [] };
      }
      await sleep(error.rateLimitMs);
      await pause(settings.pauseMs);
    }
  }
}

function parseContinuation(link, postId) {
  const url = URL.parse(link.url);
  if (url?.origin !== ORIGIN || url.username || url.password) {
    return null;
  }
  const match = url.pathname.match(
    /^\/(?:r\/\w+\/)?comments\/([a-z0-9]+)(?:\/[\w-]+)?(?:\/([a-z0-9]+))?\/?$/i,
  );
  if (!match || `t3_${match[1].toLowerCase()}` !== postId) {
    return null;
  }
  const comment = match[2] ?? '';
  const cursor =
    url.searchParams.get('after') ||
    url.searchParams.get('before') ||
    url.searchParams.get('cursor') ||
    '';
  if (!comment && !cursor) {
    return null;
  }
  return {
    ...link,
    commentId: comment && `t1_${comment}`,
    key: `${comment}/${cursor}`,
  };
}

function configureSession(browserSession) {
  const userAgent = browserSession
    .getUserAgent()
    .split(' ')
    .filter(
      (token) =>
        !token.startsWith('Electron/') && !token.startsWith(`${app.name}/`),
    )
    .join(' ');
  browserSession.setUserAgent(userAgent);
  browserSession.setPermissionRequestHandler(
    (_contents, _permission, respond) => respond(false),
  );
  browserSession.setPermissionCheckHandler(() => false);
}

function addNestedCounts(comment) {
  const subcomments = comment.subcomments.map((reply) =>
    addNestedCounts(reply),
  );
  let { unloadedCommentCount } = comment;
  for (const reply of subcomments) {
    unloadedCommentCount += reply.unloadedCommentCount;
  }
  return { ...comment, unloadedCommentCount, subcomments };
}

function buildTree(nodes) {
  const comments = [];
  for (const { comment, parentId } of nodes.values()) {
    const siblings = nodes.get(parentId)?.comment.subcomments ?? comments;
    siblings.push(comment);
  }
  return comments.map((comment) => addNestedCounts(comment));
}

function cancelDownload(event) {
  event.preventDefault();
}

export async function readThread(
  { postId, url },
  commentsLevel,
  { browserSession = session.defaultSession, pauseMs = PAUSE_MS } = {},
) {
  configureSession(browserSession);
  browserSession.on('will-download', cancelDownload);

  const queue = [{ level: 0, url }];
  const visited = new Set();
  const nodes = new Map();
  let post;
  let isRateLimited = false;
  try {
    for (const page of queue) {
      if (post) {
        await pause(pauseMs);
      }
      const {
        error,
        isRateLimited: isStopped,
        links,
        records,
        ...metadata
      } = await readPageWithRetries(
        page.url,
        postId,
        {
          initialLevel: page.level,
          maxLevel: commentsLevel,
          maxRetries: MAX_RETRIES,
          pauseMs,
        },
        browserSession,
      );
      if (error && !post) {
        throw error;
      }
      post ??= metadata;
      isRateLimited = isStopped;

      const referrer = nodes.get(page.parentId)?.comment;
      if (referrer && records.length > 0) {
        referrer.unloadedCommentCount -= page.hiddenCount;
      }

      for (const { parentId: ownParentId, ...comment } of records) {
        const isContinued =
          comment.id === page.commentId && comment.id !== page.parentId;
        const parentId =
          ownParentId || (isContinued ? page.parentId : undefined);
        const existing = nodes.get(comment.id);
        if (existing) {
          const { unloadedCommentCount } = existing.comment;
          existing.parentId ??= parentId;
          existing.comment.unloadedCommentCount =
            comment.id === page.parentId
              ? comment.unloadedCommentCount
              : Math.min(unloadedCommentCount, comment.unloadedCommentCount);
        } else {
          nodes.set(comment.id, {
            comment: { ...comment, subcomments: [] },
            parentId,
          });
        }
      }

      if (isRateLimited) {
        break;
      }
      for (const link of links) {
        const next = parseContinuation(link, postId);
        if (next && next.level < commentsLevel && !visited.has(next.key)) {
          visited.add(next.key);
          queue.push({ ...next, level: next.level + 1 });
        }
      }
    }
    if (isRateLimited) {
      console.error(
        'readreddit: The rate limit persists, returning the comments loaded so far.',
      );
    }
    return {
      ...post,
      loadedCommentCount: nodes.size,
      unloadedCommentCount:
        post.commentCount === null
          ? null
          : Math.max(0, post.commentCount - nodes.size),
      comments: buildTree(nodes),
    };
  } finally {
    browserSession.off('will-download', cancelDownload);
  }
}
