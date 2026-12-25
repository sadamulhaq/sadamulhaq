// Reads public GitHub data into profile/data/github.json.
// No token: prints a message and stops without an error, so the cards use sample data.
// API error: exits with an error, so the workflow stops before it can replace real cards.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const at = path => new URL(path, import.meta.url);
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN is not set. Nothing fetched: the cards will use sample data.');
  process.exit(0);
}
// One clear line, no stack trace. (Node on Windows crashes if it exits while a request is still closing.)
process.on('uncaughtException', error => {
  console.error(error.message);
  process.exitCode = 1;
});
const { username } = JSON.parse(await readFile(at('config.json'), 'utf8'));

async function graphql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors || !body.data?.user) {
    throw new Error(`GitHub API ${res.status}: ${body.errors?.map(e => e.message).join('; ') ?? body.message ?? 'no such user'}`);
  }
  return body.data.user;
}

const user = await graphql(`query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      contributionYears
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}`, { login: username });

// The old "Weekend log" job made automatic commits that only touch this file. They are not counted as commits.
const LOG = '.github/weekend-log.md';
const repos = [];
for (let after = null, more = true; more;) {
  const { repositories: page } = await graphql(`query($login: String!, $after: String) {
    user(login: $login) {
      repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
        pageInfo { hasNextPage endCursor }
        nodes {
          stargazerCount
          languages(first: 50) { edges { size node { name color } } }
          defaultBranchRef { target { ... on Commit { history(path: "${LOG}") { totalCount } } } }
        }
      }
    }
  }`, { login: username, after });
  repos.push(...page.nodes);
  ({ hasNextPage: more, endCursor: after } = page.pageInfo);
}

// GitHub only counts commits one year at a time.
const { contributionYears, contributionCalendar: calendar } = user.contributionsCollection;
const years = await graphql(`query($login: String!) {
  user(login: $login) {
    ${contributionYears.map(y => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { totalCommitContributions }`).join('\n')}
  }
}`, { login: username });

const languages = new Map();
for (const { size, node } of repos.flatMap(r => r.languages.edges)) {
  const seen = languages.get(node.name);
  languages.set(node.name, { name: node.name, color: node.color, size: size + (seen?.size ?? 0) });
}
const level = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

const result = {
  commits: Object.values(years).reduce((sum, y) => sum + y.totalCommitContributions, 0)
    - repos.reduce((sum, r) => sum + (r.defaultBranchRef?.target.history.totalCount ?? 0), 0),
  prs: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  stars: repos.reduce((sum, r) => sum + r.stargazerCount, 0),
  repos: repos.length,
  followers: user.followers.totalCount,
  contributions: calendar.totalContributions,
  days: calendar.weeks.flatMap(w => w.contributionDays)
    .map(d => ({ date: d.date, count: d.contributionCount, level: level[d.contributionLevel] })),
  languages: [...languages.values()].sort((a, b) => b.size - a.size),
};
await mkdir(at('data/'), { recursive: true });
await writeFile(at('data/github.json'), JSON.stringify(result, null, 1));
const { days, languages: _, ...totals } = result;
console.log(`Fetched ${days.length} days for ${username}:`, totals);
