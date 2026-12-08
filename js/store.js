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
});

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...empty(), ...JSON.parse(raw) } : empty();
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
