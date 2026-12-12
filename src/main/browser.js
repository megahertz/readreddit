import { app, BrowserWindow } from 'electron';
import { ORIGIN } from './url.js';

const ISOLATED_WORLD_ID = 1001;
const ERR_ABORTED = -3;
const DEFAULT_RATE_LIMIT_SECONDS = 60;

export function configureSession(browserSession) {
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
  browserSession.on('will-download', (event) => event.preventDefault());
}

function openUrl(win, url, onError) {
  win.loadURL(url).catch((error) => {
    // Reddit may replace the initial document before it finishes loading
    if (error.code !== 'ERR_ABORTED') {
      onError(error);
    }
  });
}

/**
 * Opens the url and resolves with the result of the script. `getScript` gets
 * the current url and may return nothing to wait for the next document.
 */
export async function runInPage(
  url,
  getScript,
  { browserSession, showBrowser },
) {
  const win = new BrowserWindow({
    height: 900,
    show: showBrowser,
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
      () => fail('Timed out waiting for Reddit to display the page.'),
      60_000,
    );
  }

  function checkNavigation(event) {
    if (
      !showBrowser &&
      event.isMainFrame &&
      URL.parse(event.url)?.origin !== ORIGIN
    ) {
      event.preventDefault();
      fail('Reddit redirected outside the public site.');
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
    if (isPage && statusCode === 403) {
      if (showBrowser) {
        console.error(
          'readreddit: Reddit restricted access. Resolve it in the browser window to continue.',
        );
      } else {
        fail(
          'Reddit returned HTTP 403. Run the login command and add --login, or try --show-browser.',
        );
      }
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
    const script = getScript(contents.getURL());
    if (!script) {
      return;
    }
    clearTimeout(timer);
    const current = generation;
    try {
      const result = await contents.executeJavaScriptInIsolatedWorld(
        ISOLATED_WORLD_ID,
        [{ code: `${script}.catch((error) => ({ error: error.message }))` }],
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

  win.on('closed', () => fail('The browser window was closed.'));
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
    openUrl(win, url, reject);
    return await promise;
  } finally {
    clearTimeout(timer);
    browserSession.webRequest.onResponseStarted(null);
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}

export async function login(browserSession) {
  const win = new BrowserWindow({
    height: 900,
    webPreferences: { session: browserSession },
    width: 1280,
  });
  const closed = new Promise((resolve) => {
    win.on('closed', resolve);
  });
  console.error('readreddit: Log in to Reddit, then close the browser window.');
  openUrl(win, `${ORIGIN}/login/`, (error) =>
    console.error(`readreddit: ${error.message}`),
  );
  await closed;
  await browserSession.cookies.flushStore();
}
