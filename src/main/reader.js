import { session } from 'electron';
import { setTimeout as sleep } from 'node:timers/promises';
import { expandComments } from '../renderer/expand.js';
import { createHelpers } from '../renderer/helpers.js';
import { readList } from '../renderer/list.js';
import { readPage } from '../renderer/page.js';
import { runInPage } from './browser.js';
import { parseContinuation, parsePostPath } from './url.js';

const MAX_RETRIES = 2;
// Reddit allows about 250 requests per 10 minutes
const PAUSE_MS = { max: 4000, min: 2000 };
const PAGE_TIMEOUT_MS = 30_000;
const USER_TIMEOUT_MS = 300_000;

function pause({ max, min }) {
  return sleep(min + Math.random() * (max - min));
}

function getOptions({
  browserSession = session.defaultSession,
  pauseMs = PAUSE_MS,
  showBrowser = false,
}) {
  return {
    browserSession,
    pauseMs,
    showBrowser,
    waiting: {
      timeoutMs: showBrowser ? USER_TIMEOUT_MS : PAGE_TIMEOUT_MS,
      waitForUser: showBrowser,
    },
  };
}

async function runWithRetries(url, getScript, options) {
  for (let retries = 0; ; retries += 1) {
    try {
      return await runInPage(url, getScript, options);
    } catch (error) {
      if (!error.rateLimitMs || retries === MAX_RETRIES) {
        throw error;
      }
      await sleep(error.rateLimitMs);
      await pause(options.pauseMs);
    }
  }
}

async function readPostPage(page, settings, options) {
  // A share link gets its ids only after a redirect
  let ids = page.postId ? page : null;

  function getScript(currentUrl) {
    ids ??= parsePostPath(new URL(currentUrl).pathname);
    if (!ids) {
      return null;
    }
    const { commentId, postId } = ids;
    const args = JSON.stringify({ ...settings, commentId, postId });
    return `(${readPage})(${args}, (${createHelpers})(), ${expandComments})`;
  }

  const result = await runWithRetries(page.url, getScript, options);
  return { ...result, commentId: ids.commentId };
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

export async function readPosts({ isSearch, url }, rawOptions = {}) {
  const options = getOptions(rawOptions);
  const args = JSON.stringify({ ...options.waiting, isSearch });
  const { posts } = await runWithRetries(
    url,
    () => `(${readList})(${args}, (${createHelpers})())`,
    options,
  );
  return { url, posts };
}

export async function readThread(target, commentsLevel, rawOptions = {}) {
  const options = getOptions(rawOptions);

  const queue = [{ ...target, level: 0 }];
  const visited = new Set();
  const nodes = new Map();
  let post;
  let requestedCommentId;
  let isRateLimited = false;
  for (const page of queue) {
    if (post) {
      await pause(options.pauseMs);
    }
    const settings = {
      ...options.waiting,
      initialLevel: page.level,
      maxLevel: commentsLevel,
      maxRetries: MAX_RETRIES,
      pauseMs: options.pauseMs,
    };
    let result;
    try {
      result = await readPostPage(page, settings, options);
    } catch (error) {
      if (!post || !error.rateLimitMs) {
        throw error;
      }
      isRateLimited = true;
      break;
    }
    const {
      commentId,
      isRateLimited: isPageRateLimited,
      links,
      records,
      ...metadata
    } = result;
    isRateLimited = isPageRateLimited;
    if (!post) {
      post = metadata;
      requestedCommentId = commentId;
    }

    const referrer = nodes.get(page.parentId)?.comment;
    if (referrer && records.length > 0) {
      referrer.unloadedCommentCount -= page.hiddenCount;
    }

    for (const { parentId: ownParentId, ...comment } of records) {
      const isContinued =
        comment.id === page.commentId && comment.id !== page.parentId;
      const parentId = ownParentId || (isContinued ? page.parentId : undefined);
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
      const next = parseContinuation(link, post.id);
      if (next && next.level < commentsLevel && !visited.has(next.key)) {
        visited.add(next.key);
        queue.push({ ...next, level: next.level + 1, postId: post.id });
      }
    }
  }
  if (isRateLimited) {
    console.error(
      'readreddit: The rate limit persists, returning the comments loaded so far.',
    );
  }
  if (requestedCommentId && !nodes.has(requestedCommentId)) {
    throw new Error('Could not find the requested comment.');
  }

  const { commentCount } = post;
  return {
    ...post,
    loadedCommentCount: nodes.size,
    unloadedCommentCount:
      commentCount === null ? null : Math.max(0, commentCount - nodes.size),
    comments: buildTree(nodes),
  };
}
