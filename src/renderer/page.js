// Serialized into the page: must not reference anything from the module scope
export async function readPage(settings, helpers, expandComments) {
  const { findAccessError, getImages, getPostInfo, getText, sleep } = helpers;

  const id = CSS.escape(settings.postId);
  const readyBy = Date.now() + settings.timeoutMs;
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
    const error = post || settings.waitForUser ? null : findAccessError();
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
  const { commentCount, ...info } = getPostInfo(post);
  if (!info.title) {
    return { error: 'The Reddit post has no readable title.' };
  }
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
    ? await expandComments(root, commentCount, settings, helpers)
    : { isRateLimited: false, links: [], records: [] };

  const body =
    post.querySelector(
      '[property="schema:articleBody"], [id$="-post-rtjson-content"]',
    ) ?? post.querySelector('[slot="text-body"]');
  return {
    ...info,
    content: getText(body),
    images: getImages(
      post.querySelectorAll(
        '[slot="post-media-container"], [slot="text-body"]',
      ),
    ),
    commentCount,
    isRateLimited,
    records,
    links,
  };
}
