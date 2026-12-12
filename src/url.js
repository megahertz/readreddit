const HOSTS = new Set([
  'new.reddit.com',
  'old.reddit.com',
  'reddit.com',
  'www.reddit.com',
]);

export function parseThreadUrl(input) {
  const url = URL.parse(input);
  const match = url?.pathname.match(
    /^\/(?:r\/\w+\/)?comments\/([a-z0-9]+)(?:\/[\w-]+)?\/?$/i,
  );
  if (
    !match ||
    !['http:', 'https:'].includes(url.protocol) ||
    !HOSTS.has(url.hostname) ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error(
      'Expected a Reddit post URL such as https://www.reddit.com/r/example/comments/abc123/title/',
    );
  }
  url.protocol = 'https:';
  url.hostname = 'www.reddit.com';
  url.hash = '';
  return { postId: `t3_${match[1].toLowerCase()}`, url: url.href };
}
