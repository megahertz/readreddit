// Serialized into the page: must not reference anything from the module scope
export async function expandComments(
  root,
  reportedCount,
  settings,
  { getImages, getText, parseDate, parseNumber, sleep },
) {
  const LAZY_SELECTOR =
    'faceplate-partial[loading="lazy"][src*="post-detail-modules"], faceplate-partial[loading="lazy"][src*="more-comments"]';
  const CONTROLS_SELECTOR = `a[href], button, [role="button"], shreddit-comment > details:not([open]) > summary, ${LAZY_SELECTOR}`;
  const SHADOW_HOSTS_SELECTOR =
    'shreddit-more-comments, shreddit-comment-tree-more, faceplate-partial, shreddit-comment, shreddit-comment-tree';
  const BUSY_SELECTOR =
    '[aria-busy="true"], faceplate-partial[src*="more-comments"] [slot="loading"], [aria-label="Loading comments"]';
  const MORE_LABEL =
    /^(?:(?:load|show|view|see)\s+)?(?:all\s+|previous\s+)?(?:\d[\d,.]*\s+)?(?:more\s+)?(?:comments|replies|reply)\b/i;

  const records = new Map();
  const links = new Map();
  const collected = new WeakSet();
  const triedLoaders = new Map();
  const controlLevels = new WeakMap();
  const skippedPartials = new WeakSet();
  let currentLevel = settings.initialLevel;
  let loaderCount = 0;

  function pause() {
    const { max, min } = settings.pauseMs;
    return sleep(min + Math.random() * (max - min));
  }

  // A comment page also displays unrelated branches below the requested one
  function getBranch() {
    return (
      settings.commentId &&
      root.querySelector(
        `shreddit-comment[thingid="${CSS.escape(settings.commentId)}"]`,
      )
    );
  }

  function findInScope(selector) {
    const branch = getBranch();
    const elements = [...(branch || root).querySelectorAll(selector)];
    return branch?.matches(selector) ? [branch, ...elements] : elements;
  }

  function getComments() {
    return findInScope('shreddit-comment');
  }

  function getId(element) {
    return element?.getAttribute('thingid') || element?.id;
  }

  function isForeign(comment) {
    return (
      comment?.hasAttribute('postid') &&
      comment.getAttribute('postid') !== settings.postId
    );
  }

  function collectComment(element) {
    const id = getId(element);
    if (!id || collected.has(element) || isForeign(element)) {
      return;
    }

    function findOwn(selector) {
      return [...element.querySelectorAll(selector)].find(
        (child) => child.closest('shreddit-comment') === element,
      );
    }

    const body = findOwn(
      '[slot="comment"], [id$="-comment-rtjson-content"], .comment-main-grid .md',
    );
    const content = getText(body);
    const images = body ? getImages([body]) : [];
    records.set(id, {
      id,
      parentId:
        element.getAttribute('parentid') ||
        getId(element.parentElement.closest('shreddit-comment')) ||
        records.get(id)?.parentId,
      author: element.getAttribute('author'),
      content,
      images,
      date: parseDate(
        element.getAttribute('created') || findOwn('time[datetime]')?.dateTime,
      ),
      votes: element.hasAttribute('score-hidden')
        ? null
        : parseNumber(element.getAttribute('score')),
    });
    if (content || images.length > 0) {
      collected.add(element);
    }
  }

  // A control belongs to the level of the load that revealed it
  function getLevel(element) {
    if (!controlLevels.has(element)) {
      controlLevels.set(element, currentLevel);
    }
    return controlLevels.get(element);
  }

  function isContinuation(element, label) {
    return (
      element.matches(
        '[slot="more-comments-permalink"], .more-comments-link',
      ) ||
      /continue (?:this|the) thread|more (?:comments|repl(?:y|ies))|view (?:more|all) replies/i.test(
        label,
      )
    );
  }

  // Reddit does not always display the number of hidden comments
  function getHiddenCount(element, label) {
    const number =
      element.querySelector('faceplate-number')?.getAttribute('number') ||
      label.match(/\d[\d,.]*/)?.[0].replaceAll(/\D/g, '');
    return Number(number) || 1;
  }

  function collectLink({ comment, element, label }) {
    const level = getLevel(element);
    if (!(links.get(element.href)?.level < level)) {
      links.set(element.href, {
        hiddenCount: getHiddenCount(element, label),
        level,
        parentId: getId(comment),
        url: element.href,
      });
    }
  }

  function toAction(element, label) {
    if (element.matches('summary')) {
      return { element, kind: 'open', label: 'collapsed comment' };
    }
    if (element.matches(LAZY_SELECTOR)) {
      return { element, kind: 'scroll', label: 'next page of comments' };
    }
    const isLoader =
      (MORE_LABEL.test(label) && /more|load|show|view|see|\d/i.test(label)) ||
      element.closest(
        'faceplate-tracker[noun="load_more_comments"], faceplate-partial[loading="action"][src*="more-comments"]',
      );
    return isLoader && !element.closest('[slot="loading"]')
      ? { element, kind: 'click', label }
      : undefined;
  }

  function isAllowed({ element, kind }) {
    if (!controlLevels.has(element)) {
      loaderCount += 1;
    }
    if (getLevel(element) < settings.maxLevel || kind === 'open') {
      return true;
    }
    skippedPartials.add(element.closest('faceplate-partial') ?? element);
    return false;
  }

  function findControls() {
    const shadowRoots = findInScope(SHADOW_HOSTS_SELECTOR)
      .map((host) => host.shadowRoot)
      .filter(Boolean);
    const controls = [];
    for (const area of [getBranch() || root, ...shadowRoots]) {
      for (const element of area.querySelectorAll(CONTROLS_SELECTOR)) {
        const comment =
          element.closest('shreddit-comment') ||
          area.host?.closest('shreddit-comment');
        const isIgnored =
          element.closest(
            '[slot="comment"], [slot="text-body"], shreddit-post',
          ) ||
          !element.checkVisibility() ||
          isForeign(comment);
        if (!isIgnored) {
          const label = (element.getAttribute('aria-label') || getText(element))
            .replaceAll(/\s+/g, ' ')
            .trim();
          const isLink = element.matches('a[href]:not([href^="#"])');
          if (!isLink || isContinuation(element, label)) {
            controls.push({ comment, element, isLink, label });
          }
        }
      }
    }
    return controls;
  }

  function findAction() {
    let action;
    for (const control of findControls()) {
      if (control.isLink) {
        collectLink(control);
      } else {
        const candidate = toAction(control.element, control.label);
        if (candidate && isAllowed(candidate)) {
          action ??= candidate;
        }
      }
    }
    return action;
  }

  function countHiddenReplies() {
    const counts = new Map();
    const counted = new Set();
    for (const { comment, element, isLink, label } of findControls()) {
      const kind = isLink ? 'link' : toAction(element, label)?.kind;
      const loader = isLink
        ? element.href
        : (element.closest('faceplate-partial') ?? element);
      if (comment && kind && kind !== 'open' && !counted.has(loader)) {
        counted.add(loader);
        const id = getId(comment);
        counts.set(id, (counts.get(id) ?? 0) + getHiddenCount(element, label));
      }
    }
    return counts;
  }

  async function runAction({ element, kind, label }) {
    const partial = element.closest('faceplate-partial[src]');
    const source = partial?.getAttribute('src');
    const commentId = getId(element.closest('shreddit-comment'));
    const key = source || [kind, commentId, element.id, label].join('|');
    if (triedLoaders.get(key) === records.size) {
      throw new Error(
        `Reddit repeated a comment loader without making progress: ${label}`,
      );
    }
    currentLevel = getLevel(element) + (kind === 'open' ? 0 : 1);
    controlLevels.set(element, currentLevel);

    const initialLoaderCount = loaderCount;
    const initialCount = getComments().length;
    const details = kind === 'open' ? element.parentElement : null;

    function isDone() {
      return (
        details?.open ||
        (partial && !partial.isConnected) ||
        (source && partial.getAttribute('src') !== source) ||
        (!partial && getComments().length !== initialCount) ||
        (!element.isConnected &&
          (kind === 'scroll' ||
            findAction() ||
            loaderCount > initialLoaderCount))
      );
    }

    async function attempt() {
      globalThis.rateLimitMs = undefined;
      const marker =
        kind === 'scroll' ? element.firstElementChild || element : element;
      marker.scrollIntoView({
        behavior: 'instant',
        block: 'center',
        inline: 'center',
      });

      // Clicks on a server-rendered component are lost until it is hydrated
      const hydrateBy = Date.now() + 5000;
      while (
        partial?.isConnected &&
        !partial.matches(':defined') &&
        Date.now() < hydrateBy
      ) {
        await sleep(150);
      }

      const deadline = Date.now() + 30_000;
      while (
        element.isConnected &&
        (element.disabled ||
          element.getAttribute('aria-disabled') === 'true') &&
        Date.now() < deadline
      ) {
        await sleep(150);
      }
      if (kind !== 'scroll' && element.isConnected && !isDone()) {
        element.click();
      }

      await sleep(200);
      while (!isDone()) {
        if (globalThis.rateLimitMs !== undefined) {
          return false;
        }
        if (Date.now() >= deadline) {
          throw new Error(`Timed out loading Reddit comments: ${label}`);
        }
        await sleep(200);
      }
      return true;
    }

    await pause();
    // The page may have expanded the control by itself during the pause
    if (isDone()) {
      return true;
    }
    triedLoaders.set(key, records.size);
    for (let retries = 0; !(await attempt()); retries += 1) {
      if (retries === settings.maxRetries) {
        return false;
      }
      await sleep(globalThis.rateLimitMs);
      // A lazy loader fires again only after it re-enters the viewport
      window.scrollTo(0, 0);
      await pause();
      if (isDone()) {
        return true;
      }
    }
    return true;
  }

  const start = Date.now();

  function isLoading() {
    return (
      (document.readyState !== 'complete' && Date.now() - start < 5000) ||
      [...root.querySelectorAll(BUSY_SELECTOR)].some(
        (element) =>
          element.checkVisibility() &&
          !skippedPartials.has(element.closest('faceplate-partial')),
      )
    );
  }

  let isRateLimited = false;
  let quietSince;
  let loadingSince;
  for (;;) {
    for (const element of getComments()) {
      collectComment(element);
    }
    const action = findAction();
    if (action) {
      quietSince = undefined;
      loadingSince = undefined;
      if (!(await runAction(action))) {
        isRateLimited = true;
        break;
      }
    } else if (isLoading()) {
      quietSince = undefined;
      loadingSince ??= Date.now();
      if (Date.now() - loadingSince > 30_000) {
        throw new Error(
          'Timed out waiting for the Reddit comment section to finish loading.',
        );
      }
      await sleep(200);
    } else {
      loadingSince = undefined;
      quietSince ??= Date.now();
      const isWaitingForFirst =
        records.size === 0 && reportedCount > 0 && Date.now() - start < 5000;
      if (!isWaitingForFirst && Date.now() - quietSince >= 1200) {
        break;
      }
      await sleep(200);
    }
  }

  // Late comments may be inserted between existing ones, so prefer DOM order
  const domIds = new Set(
    getComments()
      .map((element) => getId(element))
      .filter((id) => records.has(id)),
  );
  const ids = domIds.size === records.size ? domIds : records.keys();
  const hiddenReplies = countHiddenReplies();
  return {
    isRateLimited,
    links: [...links.values()],
    records: [...ids].map((id) => ({
      ...records.get(id),
      unloadedCommentCount: hiddenReplies.get(id) ?? 0,
    })),
  };
}
