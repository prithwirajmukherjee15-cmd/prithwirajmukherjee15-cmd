// Reads public GitHub data for the profile cards and saves it to
// profile/data/github.json. Needs GITHUB_TOKEN (the GitHub Action passes its
// built-in token). Without a token it prints a note and exits cleanly, and
// render.mjs falls back to sample data.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log("No GITHUB_TOKEN set, so no data was fetched. The cards will use sample data.");
  process.exit(0);
}

const QUERY = `
query ($login: String!, $after: String) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        stargazerCount
        primaryLanguage { name color }
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

async function query(after) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
    body: JSON.stringify({ query: QUERY, variables: { login: config.username, after } }),
  });
  if (!res.ok) throw new Error(`GitHub API answered ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.errors) throw new Error(JSON.stringify(body.errors));
  return body.data.user;
}

let user = await query(null);
const repos = [...user.repositories.nodes];
let page = user.repositories.pageInfo;
while (page.hasNextPage) {
  const next = await query(page.endCursor);
  repos.push(...next.repositories.nodes);
  page = next.repositories.pageInfo;
}

// The profile repo holds this script, so its code is left out of the languages.
const counted = repos.filter((r) => r.name.toLowerCase() !== config.username.toLowerCase());
const languages = {};
for (const repo of counted) {
  for (const { size, node } of repo.languages.edges) {
    languages[node.name] ??= { name: node.name, color: node.color, size: 0 };
    languages[node.name].size += size;
  }
}

const cc = user.contributionsCollection;
const data = {
  fetchedAt: new Date().toISOString(),
  stats: {
    commits: cc.totalCommitContributions,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: repos.reduce((sum, r) => sum + r.stargazerCount, 0),
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount,
  },
  languages: Object.values(languages).sort((a, b) => b.size - a.size),
  calendar: {
    total: cc.contributionCalendar.totalContributions,
    days: cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount })),
  },
  repos: Object.fromEntries(repos.map((r) => [r.name.toLowerCase(), { stars: r.stargazerCount, language: r.primaryLanguage?.name ?? null, color: r.primaryLanguage?.color ?? null }])),
};

await mkdir(join(here, "data"), { recursive: true });
await writeFile(join(here, "data", "github.json"), JSON.stringify(data, null, 2));
console.log(`Saved ${data.calendar.days.length} days, ${repos.length} repos, ${data.languages.length} languages.`);
