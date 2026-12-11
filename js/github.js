// Reads public repos and READMEs from the GitHub REST API. Without a token
// GitHub allows 60 requests an hour; when you link GitHub through Google
// sign-in, the short-lived token from that link raises it to 5,000 and lets
// HYR read each repo's full language breakdown. The token is never saved.
import { detectSkills } from "./skills.js";

const API = "https://api.github.com";
const README_LIMIT = 4000;

export async function loadRepos(user, { includeForks = false, token = "" } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${API}/users/${encodeURIComponent(user)}/repos?per_page=100&sort=updated`, { headers });
  if (res.status === 404) throw new Error(`GitHub user "${user}" not found.`);
  if (res.status === 403 || res.status === 429)
    throw new Error("GitHub's hourly limit for unauthenticated requests was reached. Link GitHub (after signing in) or try again in an hour.");
  if (!res.ok) throw new Error(`GitHub returned ${res.status}.`);
  const list = (await res.json()).filter((r) => includeForks || !r.fork);

  return Promise.all(
    list.map(async (r) => {
      const [readme, languages] = await Promise.all([
        loadReadme(user, r.name, headers),
        token ? loadLanguages(user, r.name, headers) : Promise.resolve(r.language ? [r.language] : []),
      ]);
      const repo = {
        name: r.name,
        url: /^https:\/\/github\.com\//.test(r.html_url) ? r.html_url : "",
        homepage: r.homepage || "",
        description: r.description || "",
        language: r.language || "",
        languages,
        topics: r.topics || [],
        fork: r.fork,
        updated: r.pushed_at,
        readme,
        enabled: true,
      };
      repo.skills = detectSkills(repo);
      return repo;
    })
  );
}

async function loadReadme(user, repo, headers) {
  try {
    const res = await fetch(`${API}/repos/${encodeURIComponent(user)}/${encodeURIComponent(repo)}/readme`, {
      headers: { ...headers, Accept: "application/vnd.github.raw" },
    });
    if (!res.ok) return "";
    const text = await res.text();
    return text.length > README_LIMIT ? text.slice(0, README_LIMIT) + "\n[README truncated]" : text;
  } catch {
    return "";
  }
}

// Languages sorted by bytes of code; drops ones under 3% of the repo.
async function loadLanguages(user, repo, headers) {
  try {
    const res = await fetch(`${API}/repos/${encodeURIComponent(user)}/${encodeURIComponent(repo)}/languages`, { headers });
    if (!res.ok) return [];
    const bytes = await res.json();
    const total = Object.values(bytes).reduce((a, b) => a + (Number(b) || 0), 0) || 1;
    return Object.entries(bytes)
      .filter(([, n]) => n / total >= 0.03)
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => String(name).slice(0, 40));
  } catch {
    return [];
  }
}
