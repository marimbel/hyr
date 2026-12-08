// Reads public repos and READMEs from the GitHub REST API (no token needed;
// GitHub allows 60 unauthenticated requests per hour per IP).
const API = "https://api.github.com";
const README_LIMIT = 4000;

export async function loadRepos(user, { includeForks = false } = {}) {
  const res = await fetch(`${API}/users/${encodeURIComponent(user)}/repos?per_page=100&sort=updated`);
  if (res.status === 404) throw new Error(`GitHub user "${user}" not found.`);
  if (res.status === 403) throw new Error("GitHub's hourly limit for unauthenticated requests was reached. Try again in an hour.");
  if (!res.ok) throw new Error(`GitHub returned ${res.status}.`);
  const list = (await res.json()).filter((r) => includeForks || !r.fork);

  return Promise.all(
    list.map(async (r) => ({
      name: r.name,
      url: /^https:\/\/github\.com\//.test(r.html_url) ? r.html_url : "",
      homepage: r.homepage || "",
      description: r.description || "",
      language: r.language || "",
      topics: r.topics || [],
      fork: r.fork,
      updated: r.pushed_at,
      readme: await loadReadme(user, r.name),
      enabled: true,
    }))
  );
}

async function loadReadme(user, repo) {
  try {
    const res = await fetch(`${API}/repos/${encodeURIComponent(user)}/${encodeURIComponent(repo)}/readme`, {
      headers: { Accept: "application/vnd.github.raw" },
    });
    if (!res.ok) return "";
    const text = await res.text();
    return text.length > README_LIMIT ? text.slice(0, README_LIMIT) + "\n[README truncated]" : text;
  } catch {
    return "";
  }
}
