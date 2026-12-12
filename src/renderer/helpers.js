// Serialized into the page: must not reference anything from the module scope
export function createHelpers() {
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

  // Previews are resized copies of the originals from i.redd.it
  function getImages(elements) {
    const images = new Set();
    for (const element of elements) {
      for (const { slot, src } of element.querySelectorAll('img')) {
        const url = URL.parse(src);
        const name = url?.pathname.match(/(?:^\/|-v0-)(\w+\.\w+)$/)?.[1];
        if (
          name &&
          slot !== 'poster' &&
          ['i.redd.it', 'preview.redd.it'].includes(url.hostname)
        ) {
          images.add(`https://i.redd.it/${name}`);
        }
      }
    }
    return [...images];
  }

  function getPostInfo(post) {
    return {
      url: new URL(
        post.getAttribute('permalink') || window.location.pathname,
        window.location.origin,
      ).href,
      id: post.id,
      title:
        post.getAttribute('post-title') ||
        getText(post.querySelector('h1, [slot="title"]')),
      author: post.getAttribute('author'),
      subreddit: post.getAttribute('subreddit-name'),
      date: parseDate(post.getAttribute('created-timestamp')),
      votes: post.hasAttribute('score-hidden')
        ? null
        : parseNumber(post.getAttribute('score')),
      type: post.getAttribute('post-type'),
      linkUrl: post.getAttribute('content-href'),
      commentCount: parseNumber(post.getAttribute('comment-count')),
    };
  }

  function findAccessError() {
    const main = document.querySelector('main') ?? document.body;
    const notice = getText(main).slice(0, 2500);
    if (
      /blocked by network security|you.ve been blocked|too many requests|whoa there, pardner|verify (?:that )?you.re human|private community/i.test(
        notice,
      )
    ) {
      return 'Reddit restricted access to this page.';
    }
    if (/^\/login\b/.test(window.location.pathname)) {
      return 'Reddit requires a login to view this page.';
    }
    return null;
  }

  return {
    findAccessError,
    getImages,
    getPostInfo,
    getText,
    parseDate,
    parseNumber,
    sleep,
  };
}
