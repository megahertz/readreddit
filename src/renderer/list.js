// Serialized into the page: must not reference anything from the module scope
export async function readList({ isSearch, timeoutMs, waitForUser }, helpers) {
  const {
    findAccessError,
    getPostInfo,
    getText,
    parseDate,
    parseNumber,
    sleep,
  } = helpers;

  function getSearchResult(unit) {
    const link = unit.querySelector('a[href*="/comments/"]');
    const [, subreddit, id] =
      link?.pathname.match(/^\/(?:r|user)\/([^/]+)\/comments\/([a-z0-9]+)/i) ??
      [];
    const [votes, commentCount] = [
      ...unit.querySelectorAll(
        '[data-testid="search-counter-row"] faceplate-number',
      ),
    ].map((element) => parseNumber(element.getAttribute('number')));
    return {
      url: link && new URL(link.pathname, window.location.origin).href,
      id: id && `t3_${id}`,
      title:
        getText(unit.querySelector('[data-testid="post-title-text"]')) ||
        getText(link),
      subreddit,
      date: parseDate(
        unit.querySelector('faceplate-timeago')?.getAttribute('ts'),
      ),
      votes: votes ?? null,
      commentCount: commentCount ?? null,
    };
  }

  function getPosts() {
    const posts = isSearch
      ? [...document.querySelectorAll('[data-testid="search-post-unit"]')].map(
          (unit) => getSearchResult(unit),
        )
      : [...document.querySelectorAll('shreddit-feed shreddit-post')].map(
          (post) => getPostInfo(post),
        );
    const unique = new Map(posts.map((post) => [post.id, post]));
    unique.delete(undefined);
    return [...unique.values()];
  }

  // Reddit displays 3 posts and loads the rest of the first page by itself
  function isFirstPageLoading(posts) {
    return (
      posts.length < 10 &&
      document.querySelector('shreddit-feed [id^="partial-more-posts"]') !==
        null
    );
  }

  const start = Date.now();
  let loadedSince;
  while (Date.now() - start < timeoutMs) {
    const posts = getPosts();
    const error = posts.length > 0 || waitForUser ? null : findAccessError();
    if (error) {
      return { error };
    }
    if (
      document.readyState === 'complete' &&
      document.querySelector('shreddit-app')
    ) {
      loadedSince ??= Date.now();
      if (
        !isFirstPageLoading(posts) &&
        Date.now() - loadedSince > (posts.length > 0 ? 1000 : 5000)
      ) {
        return { posts };
      }
    }
    await sleep(250);
  }
  return { error: 'Timed out loading the list of posts.' };
}
