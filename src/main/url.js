export const ORIGIN = 'https://www.reddit.com';
const HOSTS = new Set([
  'new.reddit.com',
  'old.reddit.com',
  'redd.it',
  'reddit.com',
  'www.reddit.com',
]);
const OWNER = String.raw`(?:r|u|user)\/[^/]+\/`;
const POST_PATH = new RegExp(
  String.raw`^\/(?:${OWNER})?comments\/([a-z0-9]+)(?:\/[^/]+)?(?:\/([a-z0-9]+))?\/?$`,
  'i',
);
const SHARE_PATH = new RegExp(String.raw`^\/${OWNER}s\/\w+\/?$`, 'i');

export function parsePostPath(pathname) {
  const match = pathname.match(POST_PATH);
  return (
    match && {
      commentId: match[2] && `t1_${match[2].toLowerCase()}`,
      postId: `t3_${match[1].toLowerCase()}`,
    }
  );
}

/**
 * Share links have no postId, it is known only after a redirect
 */
export function parsePostUrl(input) {
  const url = URL.parse(input);
  const isReddit =
    HOSTS.has(url?.hostname) &&
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.port;
  if (isReddit && url.hostname === 'redd.it') {
    url.pathname = `/comments${url.pathname}`;
  }
  const ids = isReddit ? parsePostPath(url.pathname) : null;
  const isShare = isReddit && SHARE_PATH.test(url.pathname);
  if (!ids && !isShare) {
    throw new Error(
      `Expected a Reddit post URL such as ${ORIGIN}/r/example/comments/abc123/title/`,
    );
  }
  url.protocol = 'https:';
  url.hostname = 'www.reddit.com';
  url.hash = '';
  return { ...ids, url: url.href };
}

export function parseContinuation(link, postId) {
  const url = URL.parse(link.url);
  if (url?.origin !== ORIGIN || url.username || url.password) {
    return null;
  }
  const ids = parsePostPath(url.pathname);
  const cursor =
    url.searchParams.get('after') ||
    url.searchParams.get('before') ||
    url.searchParams.get('cursor') ||
    '';
  if (ids?.postId !== postId || (!ids.commentId && !cursor)) {
    return null;
  }
  return {
    ...link,
    commentId: ids.commentId,
    key: `${ids.commentId ?? ''}/${cursor}`,
  };
}

export function buildListUrl({ search, sort, subreddit, time }) {
  const name = subreddit?.replace(/^\/?r\//, '').replace(/\/$/, '');
  if (name !== undefined && !/^[\w.]+$/.test(name)) {
    throw new Error(`Invalid subreddit name: ${subreddit}`);
  }
  const base = name ? `/r/${name}/` : '/';
  const url = new URL(
    search === undefined
      ? `${base}${sort ? `${sort}/` : ''}`
      : `${base}search/`,
    ORIGIN,
  );
  if (search !== undefined) {
    url.searchParams.set('q', search);
    url.searchParams.set('type', 'posts');
    if (sort) {
      url.searchParams.set('sort', sort);
    }
  }
  if (time) {
    url.searchParams.set('t', time);
  }
  return url.href;
}
