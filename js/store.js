// Everything is kept in this browser's localStorage. Nothing is sent anywhere
// except to the Anthropic API (when tailoring) and the public GitHub API.
const KEY = "hyr:v1";

const empty = () => ({
  apiKey: "",
  model: "claude-opus-5-5",
  docs: [],          // { id, name, text, enabled }
  github: { user: "", includeForks: false, repos: [], loadedAt: null },
  extraNotes: "",
  history: [],       // { id, createdAt, jobTitle, company, jobUrl, result }
  jobs: emptyJobs(),
  tracker: [],       // applications: { id, key, company, role, location, pay, resume, status, why, url, appliedAt, notes, addedAt, updatedAt }
});

// Application tracker statuses, in pipeline order. Same as the spreadsheet tracker.
export const TRACKER_STATUSES = [
  ["review", "To review"],
  ["applying", "Applying"],
  ["applied", "Applied"],
  ["interview", "Interview"],
  ["offer", "Offer"],
  ["closed", "Closed / Rejected"],
];
const TRACKER_KEYS = TRACKER_STATUSES.map(([k]) => k);

// Daily job finder: search preferences, when it last ran, and what it found.
function emptyJobs() {
  return {
    prefs: { roles: "", locations: "", level: "entry", exclude: "", perRun: 10, autoDaily: false },
    lastRun: null,     // ISO time of the last finished search
    items: [],         // { id, key, foundAt, title, company, location, pay, posted, url, summary, fit, why, gaps, resume, status }
  };
}
export const JOB_STATUSES = ["new", "saved", "applied", "hidden"];

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty();
    const parsed = JSON.parse(raw);
    const jobs = { ...emptyJobs(), ...(parsed.jobs || {}) };
    jobs.prefs = { ...emptyJobs().prefs, ...(jobs.prefs || {}) };
    return { ...empty(), ...parsed, jobs, tracker: Array.isArray(parsed.tracker) ? parsed.tracker : [] };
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
    // Storage full: drop hidden and old job finds, then the oldest history entries, and retry once.
    if (state.jobs.items.length > 50) {
      state.jobs.items = state.jobs.items.filter((j) => j.status !== "hidden").slice(0, 50);
      localStorage.setItem(KEY, JSON.stringify(state));
    } else if (state.history.length > 1) {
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
const safeId = (v) => (/^[a-z0-9]{1,40}$/i.test(v) ? v : uid());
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
        fork: r?.fork === true,
        updated: text(r?.updated, 40),
        readme: text(r?.readme, 5000),
        enabled: r?.enabled !== false,
      })),
      loadedAt: text(gh.loadedAt, 40) || null,
    },
    extraNotes: text(d.extraNotes),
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
    jobs: sanitizeJobs(d.jobs),
    tracker: sanitizeTracker(d.tracker),
  };
}

export function sanitizeTrackerEntry(x) {
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "");
  const now = new Date().toISOString();
  return {
    id: safeId(x?.id),
    key: text(x?.key, 600),
    company: text(x?.company, 300),
    role: text(x?.role, 300),
    location: text(x?.location, 300),
    pay: text(x?.pay, 200),
    resume: text(x?.resume, 200),
    status: TRACKER_KEYS.includes(x?.status) ? x.status : "review",
    why: text(x?.why, 1500),
    url: /^https?:\/\//.test(x?.url) ? text(x.url, 2000) : "",
    appliedAt: date(x?.appliedAt),
    notes: text(x?.notes, 5000),
    addedAt: isNaN(Date.parse(x?.addedAt)) ? now : text(x.addedAt, 40),
    updatedAt: isNaN(Date.parse(x?.updatedAt)) ? now : text(x.updatedAt, 40),
  };
}

function sanitizeTracker(t) {
  return list(t).slice(0, 2000).map(sanitizeTrackerEntry);
}

function sanitizeJobs(j) {
  const d = j && typeof j === "object" ? j : {};
  const p = d.prefs && typeof d.prefs === "object" ? d.prefs : {};
  const base = emptyJobs();
  return {
    prefs: {
      roles: text(p.roles, 2000),
      locations: text(p.locations, 500),
      level: ["entry", "mid", "any"].includes(p.level) ? p.level : base.prefs.level,
      exclude: text(p.exclude, 1000),
      perRun: Math.min(20, Math.max(3, Number(p.perRun) || base.prefs.perRun)),
      autoDaily: p.autoDaily === true,
    },
    lastRun: isNaN(Date.parse(d.lastRun)) ? null : text(d.lastRun, 40),
    items: list(d.items).slice(0, 500).map((x) => ({
      id: safeId(x?.id),
      key: text(x?.key, 600),
      foundAt: isNaN(Date.parse(x?.foundAt)) ? new Date().toISOString() : text(x.foundAt, 40),
      title: text(x?.title, 300),
      company: text(x?.company, 300),
      location: text(x?.location, 300),
      pay: text(x?.pay, 200),
      posted: text(x?.posted, 100),
      url: /^https?:\/\//.test(x?.url) ? text(x.url, 2000) : "",
      summary: text(x?.summary, 1000),
      fit: Math.min(100, Math.max(0, Math.round(Number(x?.fit) || 0))),
      why: text(x?.why, 1500),
      gaps: list(x?.gaps).slice(0, 20).map((g) => text(g, 300)),
      resume: text(x?.resume, 200),
      status: JOB_STATUSES.includes(x?.status) ? x.status : "new",
    })),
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
