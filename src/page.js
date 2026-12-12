// Serialized into the page: must not reference anything from the module scope
export async function readPage(postId, expandComments, settings) {
  function sleep(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  function parseNumber(value) {
    return /^-?\d+$/.test(value) ? Number(value) : null;
  }

  function parseDate(value) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
  }

  function getText(element) {
    return (element?.innerText ?? element?.textContent ?? '').trim();
  }

  function findAccessError() {
    const main = document.querySelector('main') ?? document.body;
    const notice = getText(main).slice(0, 2500);
    if (
      /blocked by network security|you.ve been blocked|too many requests|whoa there, pardner|verify (?:that )?you.re human|private community/i.test(
        notice,
      )
    ) {
      return 'Reddit restricted access to this thread.';
    }
    if (/^\/login\b/.test(window.location.pathname)) {
      return 'Reddit requires a login to view this thread.';
    }
    return null;
  }

  const id = CSS.escape(postId);
  const readyBy = Date.now() + 30_000;
  let post;
  let tree;
  let emptySince;
  while (Date.now() < readyBy) {
    post = document.querySelector(`shreddit-post[id="${id}"]`);
    tree = document.querySelector(
      `shreddit-comment-tree[post-id="${id}"], shreddit-comment-tree:not([post-id])`,
    );
    if (post && tree) {
      break;
    }
    if (post?.getAttribute('comment-count') === '0') {
      emptySince ??= Date.now();
      if (Date.now() - emptySince >= 1200) {
        break;
      }
    }
    const error = post ? null : findAccessError();
    if (error) {
      return { error };
    }
    post?.scrollIntoView({ block: 'end' });
    await sleep(250);
  }
  if (!post) {
    return {
      error:
        'Could not find the requested post on the page returned by Reddit.',
    };
  }
  const commentCount = parseNumber(post.getAttribute('comment-count'));
  if (!tree && commentCount !== 0) {
    return { error: 'Reddit did not display the comment section.' };
  }

  // The tree element may only point to a sibling element with the comments
  const target = tree?.getAttribute('target');
  const root = target?.startsWith('#')
    ? document.getElementById(target.slice(1))
    : tree;
  if (tree && !root) {
    return { error: 'Could not find the Reddit comment feed.' };
  }
  const { isRateLimited, links, records } = root
    ? await expandComments(root, postId, commentCount, settings, {
        getText,
        parseDate,
        parseNumber,
        sleep,
      })
    : { isRateLimited: false, links: [], records: [] };

  const title =
    post.getAttribute('post-title') ||
    getText(post.querySelector('h1, [slot="title"]'));
  if (!title) {
    return { error: 'The Reddit post has no readable title.' };
  }
  const body =
    post.querySelector(
      '[property="schema:articleBody"], [id$="-post-rtjson-content"]',
    ) ?? post.querySelector('[slot="text-body"]');
  const { origin, pathname } = window.location;
  return {
    url: new URL(post.getAttribute('permalink') || pathname, origin).href,
    id: postId,
    title,
    author: post.getAttribute('author'),
    subreddit: post.getAttribute('subreddit-name'),
    date: parseDate(post.getAttribute('created-timestamp')),
    content: getText(body),
    votes: post.hasAttribute('score-hidden')
      ? null
      : parseNumber(post.getAttribute('score')),
    type: post.getAttribute('post-type'),
    linkUrl: post.getAttribute('content-href'),
    commentCount,
    isRateLimited,
    records,
    links,
  };
}
