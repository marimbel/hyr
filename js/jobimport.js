// "Send to HYR" bookmark button.
//
// Sites like LinkedIn block automatic reading, but they show the job to you in
// your own browser. The bookmark copies the text of the job you're looking at
// and opens HYR with it in the address fragment (#...). The fragment never
// leaves your browser: it isn't sent to GitHub or anywhere else.

// Runs on the job site when the bookmark is clicked. Kept dependency-free and
// short because it becomes a javascript: URL. HYR_URL is filled in at install.
const BOOKMARKLET_SOURCE = `(() => {
  const DESC = [
    ".jobs-description__content", ".jobs-box__html-content", "#job-details",
    "#jobDescriptionText", "[data-testid='jobsearch-JobComponent-description']",
    "[data-automation-id='jobPostingDescription']",
    ".job__description", ".job-post", "#content .body", ".posting-page", ".section-wrapper.page-full-width",
    "[class*='jobDescription']", "[class*='job-description']", "[class*='JobDescription']",
    "main", "article", "[role='main']"
  ];
  const HEAD = [
    ".job-details-jobs-unified-top-card__container--two-pane", "[class*='unified-top-card']",
    ".jobsearch-JobInfoHeader-title-container", "[data-testid='jobsearch-CompanyInfoContainer']",
    "[data-automation-id='jobPostingHeader']", ".posting-headline", ".job__title"
  ];
  const txt = (el) => (el && el.innerText ? el.innerText.trim() : "");
  const first = (list, min) => {
    for (const s of list) {
      try { const t = txt(document.querySelector(s)); if (t.length >= min) return t; } catch (e) {}
    }
    return "";
  };
  let body = String(window.getSelection()).trim();
  if (body.length < 200) body = first(DESC, 200) || txt(document.body);
  let head = first(HEAD, 3);
  if (!head) head = txt(document.querySelector("h1"));
  if (head && body.startsWith(head.split("\\n")[0])) head = "";
  const text = ((head ? head + "\\n\\n" : "") + body).replace(/\\n{3,}/g, "\\n\\n").slice(0, 30000);
  if (text.length < 100) { alert("HYR couldn't find a job description on this page. Select the description text, then click the bookmark again."); return; }
  const p = new URLSearchParams({ job: text, url: location.href.split("#")[0], title: document.title });
  window.open("HYR_URL#" + p.toString(), "_blank");
})();`;

export function bookmarkletHref() {
  const hyrUrl = location.origin + location.pathname;
  const code = BOOKMARKLET_SOURCE.replace("HYR_URL", hyrUrl)
    .split("\n")
    .map((l) => l.trim())
    .join(" ");
  return "javascript:" + encodeURIComponent(code);
}

// Reads a job sent by the bookmark. Everything in it is untrusted text: it is
// only ever put into form fields, never into HTML.
export function readImportedJob() {
  if (!location.hash.startsWith("#") || !location.hash.includes("job=")) return null;
  let params;
  try {
    params = new URLSearchParams(location.hash.slice(1));
  } catch {
    return null;
  }
  // Remove the job from the address bar and history entry right away.
  history.replaceState(null, "", location.pathname + location.search);
  const text = (params.get("job") || "").slice(0, 30000).trim();
  if (!text) return null;
  const url = params.get("url") || "";
  let safeUrl = "";
  let host = "";
  try {
    const u = new URL(url);
    if (u.protocol === "https:" || u.protocol === "http:") {
      safeUrl = u.href.slice(0, 2000);
      host = u.hostname;
    }
  } catch {}
  return { text, url: safeUrl, host, title: (params.get("title") || "").slice(0, 300) };
}

// Sites that block automated reading of their job pages. For these, HYR skips
// the doomed fetch and points to the bookmark button instead.
const BLOCKING_SITES = [
  "linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "myworkdayjobs.com",
  "joinhandshake.com", "wellfound.com", "monster.com", "dice.com", "simplyhired.com",
];

export function blockingSite(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return BLOCKING_SITES.find((d) => host === d || host.endsWith("." + d)) || null;
  } catch {
    return null;
  }
}
