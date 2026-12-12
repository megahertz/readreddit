import { parseArgs } from 'node:util';
import { buildListUrl, parsePostUrl } from './url.js';

export const USAGE = `Usage:
  readreddit read <post-or-comment-url> [--comments-level <number>]
  readreddit list <subreddit> [--sort <order>] [--time <period>]
  readreddit search <text> [--subreddit <name>] [--sort <order>] [--time <period>]
  readreddit login [--profile <name>]

Options:
  --comments-level  How many times in a row to load more comments (default: 0)
  --subreddit       Search only in this subreddit
  --sort            list: hot, new, top, rising, controversial
                    search: relevance, hot, top, new, comments
  --time            hour, day, week, month, year, all
  --profile         Use a saved browser profile instead of a temporary one
                    (default for the login command: login)
  --login           Alias for --profile login
  --show-browser    Show the browser window`;

const LIST_SORTS = ['controversial', 'hot', 'new', 'rising', 'top'];
const SEARCH_SORTS = ['comments', 'hot', 'new', 'relevance', 'top'];
const TIMES = ['all', 'day', 'hour', 'month', 'week', 'year'];

const COMMANDS = {
  list: { options: ['sort', 'time'], parse: parseList },
  login: { options: [], parse: parseLogin },
  read: { options: ['comments-level'], parse: parseRead },
  search: { options: ['sort', 'subreddit', 'time'], parse: parseSearch },
};

function checkChoice(name, value, choices) {
  if (value !== undefined && !choices.includes(value)) {
    throw new Error(`--${name} must be one of: ${choices.join(', ')}`);
  }
}

function parseQuery(query, sorts) {
  checkChoice('sort', query.sort, sorts);
  checkChoice('time', query.time, TIMES);
  return {
    list: { isSearch: query.search !== undefined, url: buildListUrl(query) },
  };
}

function parseList(subreddit, { sort, time }) {
  return parseQuery({ sort, subreddit, time }, LIST_SORTS);
}

function parseSearch(search, { sort, subreddit, time }) {
  if (search.trim() === '') {
    throw new Error('Search text must not be empty');
  }
  return parseQuery({ search, sort, subreddit, time }, SEARCH_SORTS);
}

function parseRead(input, { 'comments-level': commentsLevel = '0' }) {
  if (!/^\d+$/.test(commentsLevel)) {
    throw new Error('--comments-level must be a non-negative integer');
  }
  return { commentsLevel: Number(commentsLevel), target: parsePostUrl(input) };
}

function parseLogin() {
  return { login: true };
}

export function parseCliArgs([name, ...args]) {
  if (name === '--help' || name === '-h') {
    return { help: true };
  }
  if (!Object.hasOwn(COMMANDS, name ?? '')) {
    throw new Error(name ? `Unknown command: ${name}\n\n${USAGE}` : USAGE);
  }

  const command = COMMANDS[name];
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: {
      'help': { short: 'h', type: 'boolean' },
      'login': { type: 'boolean' },
      'profile': { type: 'string' },
      'show-browser': { type: 'boolean' },
      ...Object.fromEntries(
        command.options.map((option) => [option, { type: 'string' }]),
      ),
    },
  });
  if (values.help) {
    return { help: true };
  }
  if (positionals.length !== (name === 'login' ? 0 : 1)) {
    throw new Error(USAGE);
  }
  if (values.login && values.profile !== undefined) {
    throw new Error('--login and --profile exclude each other');
  }
  const isLogin = values.login || name === 'login';
  const profile = values.profile ?? (isLogin ? 'login' : undefined);
  if (profile !== undefined && !/^[\w-]+$/.test(profile)) {
    throw new Error(
      '--profile must contain only Latin letters, digits, "-" and "_"',
    );
  }
  return {
    ...command.parse(positionals[0], values),
    profile,
    showBrowser: values['show-browser'],
  };
}
