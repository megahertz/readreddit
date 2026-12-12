import { app, session } from 'electron';
import assert from 'node:assert/strict';
import { configureSession } from '../src/main/browser.js';
import { readPosts, readThread } from '../src/main/reader.js';
import { buildListUrl, parsePostUrl } from '../src/main/url.js';

app.name = 'readreddit';
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

function page(count, tree) {
  return `<!doctype html><shreddit-post id="t3_abc" post-title="Example thread"
    author="poster" score="0" created-timestamp="2026-01-13T11:42:54.144000+0000"
    subreddit-name="example" comment-count="${count}" permalink="/comments/abc/">
      <div slot="text-body" id="browser-ua"></div>
    </shreddit-post>${tree}<script>document.getElementById('browser-ua').textContent = navigator.userAgent</script>`;
}

function html(body) {
  return new Response(body, { headers: { 'Content-Type': 'text/html' } });
}

const TREE = `<shreddit-comment-tree post-id="t3_abc">
  <shreddit-comment thingid="t1_child" parentid="t1_parent" author="child" score-hidden score="0">
    <div slot="comment">A flat reply</div>
  </shreddit-comment>
  <shreddit-comment thingid="t1_parent" author="parent" score="-2" created="2026-04-10T12:30:00Z">
    <div slot="comment">Parent only</div>
    <shreddit-comment thingid="t1_nested"><div slot="comment">Nested reply</div></shreddit-comment>
  </shreddit-comment>
  <button id="load">Load more comments</button>
  </shreddit-comment-tree>
  <script>document.querySelector('#load').onclick = event => {
    const button = event.currentTarget;
    setTimeout(() => button.outerHTML = '<shreddit-comment thingid="t1_late" parentid="t1_child"><div slot="comment">Late reply</div></shreddit-comment>', 600);
  };</script>`;

async function main() {
  await app.whenReady();
  const browserSession = session.fromPartition('fixture');
  configureSession(browserSession);
  let requestAgent;
  let reply;
  browserSession.protocol.handle('https', (request) => {
    requestAgent = request.headers.get('user-agent');
    return reply(request);
  });
  function read(
    commentsLevel = 10,
    maxPause = 0,
    url = 'https://www.reddit.com/comments/abc/',
  ) {
    return readThread(parsePostUrl(url), commentsLevel, {
      browserSession,
      pauseMs: { max: maxPause, min: maxPause },
    });
  }
  reply = () => html(page(2, TREE));
  const thread = await read();
  assert.match(
    thread.content,
    new RegExp(String.raw`Chrome/${process.versions.chrome.split('.')[0]}\.`),
  );
  assert.doesNotMatch(thread.content, /Electron\/|readreddit\//i);
  assert.equal(requestAgent, thread.content);
  assert.equal(thread.loadedCommentCount, 4);
  assert.equal(thread.votes, 0);
  assert.equal(thread.date, '2026-01-13T11:42:54.144Z');
  assert.equal(thread.comments.length, 1);
  const [parent] = thread.comments;
  assert.equal(parent.content, 'Parent only');
  assert.equal(parent.votes, -2);
  assert.deepEqual(
    parent.subcomments.map((c) => c.id),
    ['t1_child', 't1_nested'],
  );
  assert.equal(parent.subcomments[0].votes, null);
  assert.equal(parent.subcomments[0].subcomments[0].content, 'Late reply');

  const mosaic = `<shreddit-comment-tree post-id="t3_abc" target="#feed"></shreddit-comment-tree>
    <div id="feed">
      <shreddit-comment thingid="t1_root"><details><summary>Collapsed comment</summary>
        <div slot="comment">Root <a href="/comments/abc/comment/unrelated/">More replies</a></div>
        <faceplate-partial loading="action" src="/svc/shreddit/more-comments/example/t3_abc">
          <button id="slow">12 more replies</button>
        </faceplate-partial>
      </details></shreddit-comment>
      <div style="height:3500px"></div>
      <faceplate-partial id="lazy" loading="lazy" src="/svc/shreddit/post-detail-modules/r/example/abc">
        <div style="height:1px"></div>
      </faceplate-partial>
    </div>
    <script>
      customElements.define('faceplate-partial', class extends HTMLElement {});
      document.querySelector('#slow').onclick = e => {
        const loader = e.target.parentNode;
        e.target.disabled = true;
        setTimeout(() => { loader.outerHTML = '<shreddit-comment thingid="t1_slow"><div slot="comment">Slow reply</div></shreddit-comment>'; }, 5400);
      };
      new IntersectionObserver(([entry], observer) => {
        if (!entry.isIntersecting || innerHeight < 400) return;
        observer.disconnect();
        document.querySelector('#lazy').outerHTML = '<button id="next">View more comments</button>';
        const next = document.querySelector('#next');
        let batch = 0;
        next.onclick = () => {
          batch++;
          next.insertAdjacentHTML('beforebegin', '<shreddit-comment thingid="t1_page' + batch + '"><div slot="comment">Page</div></shreddit-comment>');
          if (batch === 2) next.outerHTML = '<a href="/r/example/comments/abc/comment/slow/">Continue this thread</a>';
        };
      }).observe(document.querySelector('#lazy div'));
    </script>`;
  function getUnloadedCounts({ comments }) {
    return comments.map((comment) => comment.unloadedCommentCount);
  }

  const branches = [];
  reply = (request) => {
    const path = new URL(request.url).pathname;
    if (path === '/comments/abc/') {
      return html(page(2, mosaic));
    }
    branches.push(path);
    return html(
      page(
        2,
        `<shreddit-comment-tree post-id="t3_abc">
      <shreddit-comment thingid="t1_slow" parentid="t1_root"><div slot="comment">Slow reply</div>
        <shreddit-comment thingid="t1_deep"><div slot="comment">Deep reply</div></shreddit-comment>
      </shreddit-comment>
      <a href="/comments/abc/comment/slow/?context=1">More replies</a>
      <a href="/comments/xyz/comment/else/">More replies</a>
    </shreddit-comment-tree>`,
      ),
    );
  };
  const expanded = await read();
  assert.deepEqual(branches, ['/r/example/comments/abc/comment/slow/']);
  assert.deepEqual(
    expanded.comments.map((c) => c.id),
    ['t1_root', 't1_page1', 't1_page2'],
  );
  assert.equal(
    expanded.comments[0].subcomments[0].subcomments[0].id,
    't1_deep',
  );
  assert.equal(expanded.loadedCommentCount, 5);

  assert.deepEqual(getUnloadedCounts(expanded), [0, 0, 0]);
  assert.deepEqual(getUnloadedCounts(await read(0)), [12]);

  const idsByLevel = [
    ['t1_root'],
    ['t1_root', 't1_slow'],
    ['t1_page1', 't1_root', 't1_slow'],
    ['t1_page1', 't1_page2', 't1_root', 't1_slow'],
    ['t1_deep', 't1_page1', 't1_page2', 't1_root', 't1_slow'],
  ];
  for (const [level, ids] of idsByLevel.entries()) {
    const { comments } = await read(level);
    const loaded = comments.flatMap(function flatten(comment) {
      return [comment.id, ...comment.subcomments.flatMap(flatten)];
    });
    assert.deepEqual(loaded.toSorted(), ids, `level ${level}`);
  }

  reply = () =>
    html(
      page(
        1,
        `<shreddit-comment-tree><shreddit-comment thingid="t1_auto"><details>
    <summary>Collapsed comment</summary><div slot="comment">Auto</div>
  </details></shreddit-comment></shreddit-comment-tree>
  <script>setTimeout(() => { document.querySelector('details').open = true; }, 700)</script>`,
      ),
    );
  const selfOpened = await read(0, 1500);
  assert.equal(selfOpened.comments[0].content, 'Auto');

  const limited = { headers: { 'x-ratelimit-reset': '0.3' }, status: 429 };
  const limitedTree = `<shreddit-comment-tree>
    <shreddit-comment thingid="t1_first"><div slot="comment">First</div></shreddit-comment>
    <button id="load">Load more comments</button>
  </shreddit-comment-tree>
  <script>document.querySelector('#load').onclick = async ({ target }) => {
    const response = await fetch('/svc/shreddit/more-comments/test');
    if (response.ok) target.outerHTML = await response.text();
  }</script>`;
  for (const [failures, count] of [
    [2, 2],
    [Infinity, 1],
  ]) {
    let requests = 0;
    reply = (request) => {
      if (!new URL(request.url).pathname.startsWith('/svc/')) {
        return html(page(2, limitedTree));
      }
      requests += 1;
      return requests <= failures
        ? new Response('', limited)
        : html(
            '<shreddit-comment thingid="t1_second"><div slot="comment">Second</div></shreddit-comment>',
          );
    };
    const { loadedCommentCount, unloadedCommentCount } = await read();
    assert.equal(loadedCommentCount, count);
    assert.equal(unloadedCommentCount, 2 - count);
    assert.equal(requests, 3);
  }

  let pageRequests = 0;
  reply = () => {
    pageRequests += 1;
    return pageRequests === 1 ? new Response('', limited) : html(page(0, ''));
  };
  const retried = await read();
  assert.equal(retried.id, 't3_abc');

  reply = () =>
    html(
      page(
        1,
        `<shreddit-comment-tree>
    <button onclick="this.replaceWith(this.cloneNode(true))">Load more comments</button>
  </shreddit-comment-tree>`,
      ),
    );
  await assert.rejects(() => read(), /repeated a comment loader/);

  reply = () => html(page(0, ''));
  const empty = await read();
  assert.deepEqual(empty.comments, []);
  for (const status of [403, 429]) {
    reply = () => new Response('Unavailable', { ...limited, status });
    await assert.rejects(() => read(), new RegExp(`HTTP ${status}`));
  }
  reply = () => html('<main>You have been blocked by network security.</main>');
  await assert.rejects(() => read(), /restricted access/);

  const branchTree = `<shreddit-comment-tree post-id="t3_abc">
    <shreddit-comment thingid="t1_one"><div slot="comment">One
      <img src="https://preview.redd.it/pic1.png?width=640"></div>
      <faceplate-partial loading="action" src="/svc/shreddit/more-comments/one"><button>4 more replies</button></faceplate-partial>
    </shreddit-comment>
    <shreddit-comment thingid="t1_two"><div slot="comment">Two</div>
      <faceplate-partial loading="action" src="/svc/shreddit/more-comments/two"><button>5 more replies</button></faceplate-partial>
    </shreddit-comment></shreddit-comment-tree>
    <script>
      customElements.define('faceplate-partial', class extends HTMLElement {});
      for (const button of document.querySelectorAll('button')) button.onclick = () => {
        button.parentNode.outerHTML = '<shreddit-comment thingid="t1_reply"><div slot="comment">Reply</div></shreddit-comment>';
      };
    </script>`;
  const branchPath = '/r/example/comments/abc/title/one/';
  reply = (request) =>
    new URL(request.url).pathname === branchPath
      ? html(page(11, branchTree))
      : new Response('', { headers: { location: branchPath }, status: 302 });
  for (const path of [branchPath, '/r/example/s/Share1']) {
    const branch = await read(1, 0, `https://www.reddit.com${path}`);
    assert.deepEqual(
      branch.comments.map((comment) => comment.id),
      ['t1_one'],
    );
    assert.deepEqual(branch.comments[0].images, ['https://i.redd.it/pic1.png']);
    assert.equal(branch.comments[0].subcomments[0].id, 't1_reply');
  }
  reply = () => html(page(11, branchTree));
  await assert.rejects(
    () => read(0, 0, 'https://www.reddit.com/comments/abc/comment/gone/'),
    /Could not find the requested comment/,
  );

  const requested = [];
  reply = (request) => {
    const { pathname, search } = new URL(request.url);
    requested.push(pathname + search);
    return pathname.includes('/search/')
      ? html(`<shreddit-app></shreddit-app><div data-testid="search-post-unit">
          <a href="/r/example/comments/abc/title/?x=1"><span data-testid="post-title-text">Found</span></a>
          <faceplate-timeago ts="2026-01-13T11:42:54.144000+0000"></faceplate-timeago>
          <div data-testid="search-counter-row"><faceplate-number number="7"></faceplate-number><faceplate-number number="3"></faceplate-number></div>
        </div>`)
      : html(
          `<shreddit-app></shreddit-app><shreddit-feed>${page(2, '')}<div id="partial-more-posts-1"></div></shreddit-feed>
          <script>setTimeout(() => {
            document.querySelector('#partial-more-posts-1').outerHTML =
              '<shreddit-post id="t3_late" post-title="Late"></shreddit-post>';
          }, 2500)</script>`,
        );
  };
  const options = { browserSession };
  const listUrl = buildListUrl({
    sort: 'top',
    subreddit: 'r/example',
    time: 'week',
  });
  const list = await readPosts({ isSearch: false, url: listUrl }, options);
  assert.deepEqual(
    list.posts.map(({ commentCount, id, title }) => [id, title, commentCount]),
    [
      ['t3_abc', 'Example thread', 2],
      ['t3_late', 'Late', null],
    ],
  );
  const searchUrl = buildListUrl({ search: 'a & b', subreddit: 'example' });
  const found = await readPosts({ isSearch: true, url: searchUrl }, options);
  assert.deepEqual(found.posts, [
    {
      url: 'https://www.reddit.com/r/example/comments/abc/title/',
      id: 't3_abc',
      title: 'Found',
      subreddit: 'example',
      date: '2026-01-13T11:42:54.144Z',
      votes: 7,
      commentCount: 3,
    },
  ]);
  assert.deepEqual(requested, [
    '/r/example/top/?t=week',
    '/r/example/search/?q=a+%26+b&type=posts',
  ]);

  console.info('browser assertions passed');
}

main().then(
  () => app.exit(),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
