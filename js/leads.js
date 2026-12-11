// Daily job leads, straight from companies' public job boards.
//
// Many companies post jobs through Greenhouse, Lever or Ashby, and all three
// publish each company's open jobs as public JSON with no key and no sign-in.
// HYR reads those boards from your browser once a day, skips jobs you've
// already seen, ranks the rest against your target roles, skills and places,
// and keeps the top 25, 50, 75 or 100 (your choice). Nothing about you is sent
// to these sites: the request only names the company's board.

const SOURCES = {
  greenhouse: {
    label: "Greenhouse",
    url: (slug) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`,
    parse: (data) =>
      (data?.jobs || []).map((j) => ({
        id: String(j.id),
        title: j.title,
        url: j.absolute_url,
        location: j.location?.name,
        posted: j.first_published || j.updated_at,
      })),
  },
  lever: {
    label: "Lever",
    url: (slug) => `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
    parse: (data) =>
      (Array.isArray(data) ? data : []).map((j) => ({
        id: String(j.id),
        title: j.text,
        url: j.hostedUrl,
        location: j.categories?.location || (j.workplaceType === "remote" ? "Remote" : ""),
        team: j.categories?.team,
        posted: j.createdAt ? new Date(j.createdAt).toISOString() : "",
      })),
  },
  ashby: {
    label: "Ashby",
    url: (slug) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`,
    parse: (data) =>
      (data?.jobs || [])
        .filter((j) => j.isListed !== false)
        .map((j) => ({
          id: String(j.id),
          title: j.title,
          url: j.jobUrl,
          location: j.isRemote && !/remote/i.test(j.location || "") ? `${j.location || ""} (Remote)`.trim() : j.location,
          team: j.department || j.team,
          posted: j.publishedAt,
        })),
  },
};

export const sourceLabel = (type) => SOURCES[type]?.label || type;

const SLUG = /^[A-Za-z0-9._-]{1,80}$/;

// Turns a careers-page link (or "greenhouse:slug") into { type, slug }.
export function parseBoard(input) {
  const raw = String(input || "").trim();
  const short = raw.match(/^(greenhouse|lever|ashby)\s*[:/]\s*([A-Za-z0-9._-]{1,80})$/i);
  if (short) return { type: short[1].toLowerCase(), slug: short[2] };
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const first = u.pathname.split("/").filter(Boolean)[0] || "";
  let type = null;
  let slug = "";
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    type = "greenhouse";
    slug = u.searchParams.get("for") || (first === "embed" ? "" : first);
    if (host.startsWith("boards-api.")) slug = u.pathname.split("/").filter(Boolean)[2] || "";
  } else if (host === "jobs.lever.co" || host === "api.lever.co") {
    type = "lever";
    slug = host === "api.lever.co" ? u.pathname.split("/").filter(Boolean)[2] || "" : first;
  } else if (host === "jobs.ashbyhq.com" || host === "api.ashbyhq.com") {
    type = "ashby";
    slug = host === "api.ashbyhq.com" ? u.pathname.split("/").filter(Boolean)[2] || "" : first;
  }
  slug = decodeURIComponent(slug || "");
  return type && SLUG.test(slug) ? { type, slug } : null;
}

const httpsOnly = (v) => {
  try {
    const u = new URL(String(v));
    return u.protocol === "https:" ? u.href.slice(0, 2000) : "";
  } catch {
    return "";
  }
};
const str = (v, max) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/\s+/g, " ").trim().slice(0, max);

async function fetchBoard(board) {
  const src = SOURCES[board.type];
  if (!src || !SLUG.test(board.slug)) throw new Error("not a supported job board");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(src.url(board.slug), {
      signal: ctrl.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
    });
    if (res.status === 404) throw new Error("board not found, check the link");
    if (!res.ok) throw new Error(`the board returned ${res.status}`);
    const text = await res.text();
    if (text.length > 15_000_000) throw new Error("the board's response was too large");
    return src.parse(JSON.parse(text)).slice(0, 3000);
  } catch (err) {
    if (err.name === "AbortError") throw new Error("timed out");
    if (err instanceof TypeError) throw new Error("couldn't reach the board (network or browser blocked it)");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const words = (s) =>
  String(s || "")
    .split(/[,\n;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

// So "California" also matches "San Jose, CA".
const STATES = {alabama:"al",alaska:"ak",arizona:"az",arkansas:"ar",california:"ca",colorado:"co",connecticut:"ct",delaware:"de",florida:"fl",georgia:"ga",hawaii:"hi",idaho:"id",illinois:"il",indiana:"in",iowa:"ia",kansas:"ks",kentucky:"ky",louisiana:"la",maine:"me",maryland:"md",massachusetts:"ma",michigan:"mi",minnesota:"mn",mississippi:"ms",missouri:"mo",montana:"mt",nebraska:"ne",nevada:"nv","new hampshire":"nh","new jersey":"nj","new mexico":"nm","new york":"ny","north carolina":"nc","north dakota":"nd",ohio:"oh",oklahoma:"ok",oregon:"or",pennsylvania:"pa","rhode island":"ri","south carolina":"sc","south dakota":"sd",tennessee:"tn",texas:"tx",utah:"ut",vermont:"vt",virginia:"va",washington:"wa","west virginia":"wv",wisconsin:"wi",wyoming:"wy"};
function placeMatches(loc, place) {
  if (place === "remote") return /remote|anywhere|distributed/.test(loc);
  if (loc.includes(place)) return true;
  const abbr = STATES[place] || (/^[a-z]{2}$/.test(place) && Object.values(STATES).includes(place) ? place : "");
  return !!abbr && new RegExp(`(,|\\b)\\s*${abbr}\\b`).test(loc) && /,/.test(loc);
}

function score(job, { keywords, locations, skills }) {
  const title = job.title.toLowerCase();
  const hay = `${title} ${(job.team || "").toLowerCase()}`;
  const loc = (job.location || "").toLowerCase();
  let s = 0;
  const kwHits = keywords.filter((k) => hay.includes(k));
  s += kwHits.length * 10;
  s += skills.filter((k) => k.length > 2 && hay.includes(k)).length * 3;
  const locHit = !locations.length || locations.some((l) => placeMatches(loc, l));
  if (locations.length && locHit) s += 6;
  const ageDays = job.posted ? (Date.now() - Date.parse(job.posted)) / 864e5 : 60;
  if (!isNaN(ageDays)) s += Math.max(0, 6 - ageDays / 5); // newer is better
  if (/\b(senior|sr\.?|staff|principal|director|head of|vp)\b/.test(title)) s -= 2;
  return { score: s, kwHit: kwHits.length > 0, locHit };
}

// Fetches every board, drops seen jobs, ranks the rest and returns up to `limit`.
// `onProgress(done, total)` is called as boards finish.
export async function findLeads({ boards, keywords, locations, onlyMatches, skills, seen, limit, onProgress }) {
  const prefs = {
    keywords: words(keywords),
    locations: words(locations),
    skills: (skills || []).map((x) => x.name.toLowerCase()),
  };
  const seenSet = new Set(seen);
  const errors = [];
  const found = [];
  let done = 0;
  const queue = [...boards];
  const worker = async () => {
    while (queue.length) {
      const b = queue.shift();
      try {
        for (const j of await fetchBoard(b)) {
          const url = httpsOnly(j.url);
          const id = `${b.type}:${b.slug}:${str(j.id, 80)}`;
          const title = str(j.title, 200);
          if (!url || !title || seenSet.has(id)) continue;
          found.push({
            id,
            title,
            company: str(b.name || b.slug, 120),
            location: str(j.location, 160),
            team: str(j.team, 120),
            url,
            posted: isNaN(Date.parse(j.posted)) ? "" : new Date(j.posted).toISOString(),
            source: b.type,
          });
        }
      } catch (err) {
        errors.push(`${b.name || b.slug}: ${err.message}`);
      }
      onProgress?.(++done, boards.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, boards.length) }, worker));

  const ranked = found
    .map((j) => ({ ...j, ...score(j, prefs) }))
    .filter((j) => !onlyMatches || ((!prefs.keywords.length || j.kwHit) && j.locHit))
    .sort((a, b) => b.score - a.score);
  // Spread picks across companies so one big board doesn't take every slot.
  const perCompany = new Map();
  const cap = Math.max(5, Math.ceil(limit / Math.max(1, boards.length)) * 2);
  const picked = [];
  const spill = [];
  for (const j of ranked) {
    const n = perCompany.get(j.company) || 0;
    (n < cap ? picked : spill).push(j);
    perCompany.set(j.company, n + 1);
  }
  const leads = [...picked, ...spill].slice(0, limit).map(({ kwHit, locHit, score, ...j }) => ({ ...j, match: Math.round(score) }));
  return { leads, errors, totalOpen: found.length, matched: ranked.length };
}
