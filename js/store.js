// Everything is kept in this browser's localStorage. Nothing is sent anywhere
// except to the Anthropic API (when tailoring) and the public GitHub API.
const KEY = "hyr:v1";

const empty = () => ({
  apiKey: "",
  model: "claude-opus-5-5",
  docs: [],          // { id, name, text, enabled }
  github: { user: "", includeForks: false, repos: [], loadedAt: null },
  extraNotes: "",
  skills: [],        // { name, from: [repo names] } skills you confirmed, e.g. picked from your GitHub projects
  history: [],       // { id, createdAt, jobTitle, company, jobUrl, result }
  jobs: [],          // tracker: { id, company, title, url, location, salary, notes, status, appliedAt, events: [{ status, at }], historyId }
  leads: emptyLeads(),
});

export const LEAD_COUNTS = [25, 50, 75, 100];
export const JOB_STATUSES = ["saved", "applied", "interview", "offer", "hired", "closed"];

function emptyLeads() {
  return {
    perDay: 25,
    keywords: "",      // target roles, comma separated
    locations: "",     // places, comma separated ("Remote" works)
    onlyMatches: true,
    boards: [],        // { type: greenhouse|lever|ashby, slug, name }
    lastRun: "",       // local date YYYY-MM-DD of the last daily fetch
    items: [],         // { id, title, company, location, team, url, posted, source, match, addedOn }
    seen: [],          // ids already shown, so a job is never a "new lead" twice
  };
}

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty();
    const saved = JSON.parse(raw);
    return { ...empty(), ...saved, leads: { ...emptyLeads(), ...(saved.leads || {}) } };
  } catch {
    return empty();
  }
}

export function get() {
  return state;
}

export function update(fn) {
  fn(state);
  save();
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (err) {
    // Storage full: drop the oldest history entries and retry once.
    if (state.history.length > 1) {
      state.history = state.history.slice(0, Math.ceil(state.history.length / 2));
      localStorage.setItem(KEY, JSON.stringify(state));
    } else {
      throw err;
    }
  }
}

export function exportJson({ includeKey = false } = {}) {
  const copy = structuredClone(state);
  if (!includeKey) copy.apiKey = "";
  return JSON.stringify(copy, null, 2);
}

// Backups are untrusted files: someone could send a booby-trapped one. Rebuild
// the state from known fields only, as plain text, and never take an API key
// from a file.
const text = (v, max = 200000) => (typeof v === "string" ? v.slice(0, max) : v == null ? "" : String(v).slice(0, max));
const list = (v) => (Array.isArray(v) ? v : []);
const safeId = (v) => (typeof v === "string" && /^[a-z0-9]{1,40}$/i.test(v) ? v : uid());
const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

function cleanResult(r) {
  // Rebuild a tailoring result by walking it as JSON and keeping only strings,
  // numbers, booleans, arrays and plain objects.
  const walk = (v, depth = 0) => {
    if (depth > 8) return null;
    if (typeof v === "string") return text(v, 20000);
    if (typeof v === "number" || typeof v === "boolean") return v;
    if (Array.isArray(v)) return v.slice(0, 200).map((x) => walk(x, depth + 1));
    if (v && typeof v === "object") {
      const o = {};
      for (const [k, x] of Object.entries(v)) if (/^[a-z_]{1,40}$/.test(k)) o[k] = walk(x, depth + 1);
      return o;
    }
    return null;
  };
  return walk(r);
}

export function cleanSkills(v) {
  const seen = new Set();
  return list(v)
    .map((x) => ({ name: text(typeof x === "string" ? x : x?.name, 80).trim(), from: list(x?.from).map((f) => text(f, 200)).slice(0, 50) }))
    .filter((x) => x.name && !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase()))
    .slice(0, 200);
}

const httpsUrl = (v) => (/^https:\/\//i.test(v) ? text(v, 2000) : "");
const isoDate = (v) => (typeof v === "string" && !isNaN(Date.parse(v)) ? v.slice(0, 40) : "");
const dayStr = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

export function cleanJob(j) {
  const status = JOB_STATUSES.includes(j?.status) ? j.status : "saved";
  return {
    id: safeId(j?.id),
    company: text(j?.company, 120).trim(),
    title: text(j?.title, 200).trim(),
    url: /^https?:\/\//i.test(j?.url) ? text(j.url, 2000) : "",
    location: text(j?.location, 160),
    salary: text(j?.salary, 80),
    notes: text(j?.notes, 4000),
    status,
    appliedAt: dayStr(j?.appliedAt),
    createdAt: isoDate(j?.createdAt) || new Date().toISOString(),
    events: list(j?.events)
      .filter((e) => JOB_STATUSES.includes(e?.status) && isoDate(e?.at))
      .map((e) => ({ status: e.status, at: e.at.slice(0, 40) }))
      .slice(-50),
    historyId: typeof j?.historyId === "string" && /^[a-z0-9]{1,40}$/i.test(j.historyId) ? j.historyId : "",
    leadId: text(j?.leadId, 300),
  };
}

function cleanLeads(l) {
  const d = l && typeof l === "object" ? l : {};
  const SRC = ["greenhouse", "lever", "ashby"];
  return {
    perDay: LEAD_COUNTS.includes(d.perDay) ? d.perDay : 25,
    keywords: text(d.keywords, 1000),
    locations: text(d.locations, 500),
    onlyMatches: d.onlyMatches !== false,
    boards: list(d.boards)
      .filter((b) => SRC.includes(b?.type) && /^[A-Za-z0-9._-]{1,80}$/.test(b?.slug))
      .map((b) => ({ type: b.type, slug: b.slug, name: text(b?.name, 120) }))
      .slice(0, 200),
    lastRun: dayStr(d.lastRun),
    items: list(d.items)
      .map((x) => ({
        id: text(x?.id, 300),
        title: text(x?.title, 200),
        company: text(x?.company, 120),
        location: text(x?.location, 160),
        team: text(x?.team, 120),
        url: httpsUrl(x?.url),
        posted: isoDate(x?.posted),
        source: SRC.includes(x?.source) ? x.source : "",
        match: Number.isFinite(x?.match) ? Math.round(x.match) : 0,
        addedOn: dayStr(x?.addedOn),
      }))
      .filter((x) => x.id && x.title && x.url)
      .slice(0, 1500),
    seen: list(d.seen).map((x) => text(x, 300)).slice(-20000),
  };
}

export function sanitizeState(data) {
  const d = data && typeof data === "object" ? data : {};
  const gh = d.github && typeof d.github === "object" ? d.github : {};
  return {
    apiKey: "",
    model: MODELS.includes(d.model) ? d.model : "claude-opus-5-5",
    docs: list(d.docs).map((x) => ({ id: safeId(x?.id), name: text(x?.name, 200), text: text(x?.text), enabled: x?.enabled !== false })),
    github: {
      user: text(gh.user, 39).replace(/[^a-z0-9-]/gi, ""),
      includeForks: gh.includeForks === true,
      repos: list(gh.repos).map((r) => ({
        name: text(r?.name, 200),
        url: /^https:\/\/github\.com\//.test(r?.url) ? text(r.url, 500) : "",
        homepage: /^https?:\/\//.test(r?.homepage) ? text(r.homepage, 500) : "",
        description: text(r?.description, 1000),
        language: text(r?.language, 100),
        topics: list(r?.topics).map((t) => text(t, 100)),
        languages: list(r?.languages).map((t) => text(t, 40)).slice(0, 30),
        skills: list(r?.skills).map((t) => text(t, 80)).slice(0, 30),
        fork: r?.fork === true,
        updated: text(r?.updated, 40),
        readme: text(r?.readme, 5000),
        enabled: r?.enabled !== false,
      })),
      loadedAt: text(gh.loadedAt, 40) || null,
    },
    extraNotes: text(d.extraNotes),
    skills: cleanSkills(d.skills),
    history: list(d.history).map((h) => ({
      id: safeId(h?.id),
      createdAt: isNaN(Date.parse(h?.createdAt)) ? new Date().toISOString() : text(h.createdAt, 40),
      jobTitle: text(h?.jobTitle, 300),
      company: text(h?.company, 300),
      jobUrl: /^https?:\/\//.test(h?.jobUrl) ? text(h.jobUrl, 2000) : "",
      jobText: text(h?.jobText),
      model: text(h?.model, 60),
      usage: cleanResult(h?.usage),
      result: cleanResult(h?.result),
      ...(typeof h?.editedHtml === "string" ? { editedHtml: text(h.editedHtml) } : {}),
    })),
    jobs: list(d.jobs).map(cleanJob).filter((j) => j.company || j.title).slice(0, 2000),
    leads: cleanLeads(d.leads),
  };
}

export function importJson(raw) {
  const clean = sanitizeState(JSON.parse(raw));
  clean.apiKey = state.apiKey; // keep this device's key; a file can't set it
  state = clean;
  save();
}

export function wipe() {
  localStorage.removeItem(KEY);
  state = empty();
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
