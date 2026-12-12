# readreddit

Read Reddit threads with nested comments, subreddits, and search results as JSON
on stdout. The CLI uses the Chromium browser bundled with Electron 45.7.0. It
runs headless on Linux without X11, Wayland, or Xvfb. On macOS and Windows, the
browser window stays hidden.

## Install as an agent skill

```sh
npx skills add megahertz/readreddit -g
```

This works with Claude Code, Codex, Cursor, OpenCode, and other agents. Omit
`-g` to install the skill only for the current project. Runtime dependencies and
Electron are downloaded on first use.

## Command line

From the project directory, run the launcher with Node.js 22.12 or later and
npm. Linux also requires Electron's system libraries.

```sh
node skill.js read 'https://www.reddit.com/comments/17913/' > thread.json
```

The launcher checks the project's runtime dependencies and runs
`npm install --omit=dev` in the project directory if any are missing. Electron
downloads its binary on first launch. Setup messages go to stderr so that
`thread.json` contains only the result.

To make the `readreddit` command available from any directory, run the following
in the project checkout.

```sh
npm ci
npm link
readreddit read 'https://www.reddit.com/comments/17913/' > thread.json
```

## Usage

`readreddit <command> <argument> [options]`

```sh
# A thread, or only one branch if the link points to a comment
readreddit read 'https://www.reddit.com/comments/17913/'
readreddit read 'https://www.reddit.com/comments/17913/comment/c146/' --comments-level 1

# Posts of a subreddit
readreddit list electronjs --sort top --time week

# Search
readreddit search 'headless mode' --subreddit electronjs --sort new
```

Share links such as `/r/<name>/s/<id>` and `redd.it` links also work. To change
the order of comments, add `?sort=` with `confidence`, `top`, `new`,
`controversial`, `old`, or `qa` to the post URL.

| Option                      | Description                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `--comments-level <number>` | For `read`: how many times in a row to load more comments, 0 by default                                        |
| `--subreddit <name>`        | Search only in this subreddit                                                                                  |
| `--sort <order>`            | `list`: `hot`, `new`, `top`, `rising`, `controversial`. `search`: `relevance`, `hot`, `top`, `new`, `comments` |
| `--time <period>`           | `hour`, `day`, `week`, `month`, `year`, `all`                                                                  |
| `--profile <name>`          | Use a saved browser profile instead of a temporary one                                                         |
| `--login`                   | Alias for `--profile login`                                                                                    |
| `--show-browser`            | Show the browser window                                                                                        |

### Comment levels

Level 0 returns only the comments already on the page. Everything revealed by a
button, a lazy page, or a “Continue this thread” link is one level deeper, and
every branch is loaded up to the limit. Large threads take minutes at level 1
and above, so prefer reading a single branch. Use a large number, such as 999,
to read the whole thread.

### Logging in

Reddit often blocks search for visitors who are not logged in. Log in once and
add `--login` to use this session:

```sh
readreddit login
readreddit search 'headless mode' --login
```

The first command opens a browser window. Log in and close it. Reddit may
restrict accounts used for automation, so a separate account is safer. To keep
several accounts, pass `--profile <name>` to all commands instead of `--login`.

If Reddit asks for a confirmation, add `--show-browser` and complete it in the
window. The reader waits up to 5 minutes.

### Browser profiles

By default, each run uses a new profile in `readreddit/profiles` inside the
system temporary directory and deletes it afterwards. The `login` command saves
its profile as `profiles/login`, or `profiles/<name>`, in the standard Electron
directory:

- Linux: `~/.config/readreddit`
- macOS: `~/Library/Application Support/readreddit`
- Windows: `%APPDATA%\readreddit`

A saved profile gives access to the account, so keep it private. Delete its
directory to log out. Commands that use the same saved profile wait for each
other.

## Output

- The post includes `url`, `id`, `title`, `author`, `subreddit`, `date`,
  `content`, `votes`, `type`, `linkUrl`, and `images` with links to the original
  pictures. Text preserves paragraph breaks. Dates use ISO 8601 in UTC. The
  `votes` field holds Reddit's displayed score, or `null` when the score is
  hidden or missing.
- The `comments` array contains top-level comments in page order. Each has an
  `id`, `date`, `author`, `content`, `images`, `votes`, `unloadedCommentCount`,
  and a `subcomments` array of replies. Here `unloadedCommentCount` is the
  number of replies still hidden in the comment's whole branch, as displayed by
  Reddit. A hidden part without a displayed number counts as 1.
- `commentCount` is Reddit's post counter. `loadedCommentCount` is the number of
  unique comments in the exported tree. The post's `unloadedCommentCount` is the
  difference between them: comments that were not expanded, plus any that Reddit
  counts but does not display. If fewer comments were loaded than its counter
  reports, the CLI reports both counts on stderr.
- A list of posts or search results is an object with `url` and `posts`. It
  contains the first page of results, without post content. Search results have
  fewer fields.

## How it works

Each invocation uses the bundled Chromium user agent, runs the page's
JavaScript, and reads the rendered content. The reader expands collapsed
threads, clicks reply-loading buttons, scrolls to load more comments, and
follows “Continue this thread” links. It attaches replies to their parents by
Reddit ID and finishes when all controls and continuation links within
`--comments-level` have been processed.

The reader paces itself like a regular visitor: it performs one action at a time
with a random pause of 2–4 seconds, so large threads take minutes. If Reddit
answers with HTTP 429, the reader waits until the rate limit resets, which can
take about 10 minutes, and repeats the request. After two failed retries in a
row it returns the comments loaded so far and prints a warning to stderr.

A successful read exits with status 0. If a loader stalls, Reddit restricts
access, or a request returns another HTTP error such as 403, the CLI exits with
an error, leaves stdout empty, and writes the reason to stderr.

## Tests

Run `npm run lint` and `npm test` after installing dependencies. The tests open
local fixtures in Electron and cover nested replies, scrolling, slow and
repeated loads, continuation links, comment levels, deduplication, user-agent
consistency, HTTP errors, and stalled controls.
