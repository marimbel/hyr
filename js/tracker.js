// Job tracker (every job you saved, applied to, interviewed for, were offered
// or hired for) and the daily job leads inbox. Everything stays in this
// browser's local storage like the rest of HYR.
import * as store from "./store.js";
import { findLeads, parseBoard, sourceLabel } from "./leads.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Only http(s) links ever become hrefs.
const safeHref = (u) => (/^https?:\/\//i.test(u || "") ? esc(u) : "");

export const STAGES = [
  { id: "saved", label: "Saved" },
  { id: "applied", label: "Applied" },
  { id: "interview", label: "Interviewing" },
  { id: "offer", label: "Offer" },
  { id: "hired", label: "Hired" },
  { id: "closed", label: "Not moving forward" },
];
const stageLabel = (id) => STAGES.find((s) => s.id === id)?.label || id;
// List order: furthest along first, closed ones last.
const RANK = { hired: 0, offer: 1, interview: 2, applied: 3, saved: 4, closed: 5 };

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtDay = (iso) => {
  if (!iso) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const daysAgo = (iso) => {
  if (!iso) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso);
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 864e5));
};
const ago = (n) => (n == null ? "" : n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`);

let layout = "board";
let editingId = null;

// ---------------- tracker: data ----------------

export function addJob(fields) {
  const now = new Date().toISOString();
  const job = store.cleanJob({
    ...fields,
    id: store.uid(),
    createdAt: now,
    events: [{ status: fields.status || "saved", at: now }],
    appliedAt: fields.appliedAt || (fields.status && fields.status !== "saved" ? today() : ""),
  });
  store.update((s) => s.jobs.unshift(job));
  renderTracker();
  renderLeads();
  return job;
}

function setStage(id, status) {
  store.update((s) => {
    const j = s.jobs.find((x) => x.id === id);
    if (!j || j.status === status) return;
    j.status = status;
    j.events.push({ status, at: new Date().toISOString() });
    if (status !== "saved" && !j.appliedAt) j.appliedAt = today();
  });
  renderTracker();
  renderLeads();
}

// ---------------- tracker: rendering ----------------

function filteredJobs() {
  const q = ($("#tracker-search")?.value || "").trim().toLowerCase();
  const jobs = store.get().jobs;
  return q ? jobs.filter((j) => `${j.company} ${j.title} ${j.location} ${j.notes}`.toLowerCase().includes(q)) : jobs;
}

function stageSelect(j) {
  return `<select class="stage-select stage-${esc(j.status)}" data-stage="${esc(j.id)}" aria-label="Stage">
    ${STAGES.map((s) => `<option value="${s.id}" ${s.id === j.status ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
  </select>`;
}

function lastUpdate(j) {
  const e = j.events[j.events.length - 1];
  return e ? e.at : j.createdAt;
}

function renderStats() {
  const jobs = store.get().jobs;
  const n = (id) => jobs.filter((j) => j.status === id).length;
  const applied = jobs.filter((j) => j.status !== "saved").length;
  const heard = jobs.filter((j) => ["interview", "offer", "hired"].includes(j.status) || j.events.some((e) => e.status === "interview")).length;
  const rate = applied ? Math.round((heard / applied) * 100) : 0;
  const thisWeek = jobs.filter((j) => j.appliedAt && daysAgo(j.appliedAt) < 7).length;
  const tile = (label, value, sub = "", cls = "") =>
    `<div class="stat ${cls}"><div class="stat-value">${esc(String(value))}</div><div class="stat-label">${esc(label)}</div>${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ""}</div>`;
  $("#tracker-stats").innerHTML =
    tile("Applied", applied, `${thisWeek} this week`) +
    tile("Interviewing", n("interview")) +
    tile("Offers", n("offer"), "", "s-offer") +
    tile("Hired", n("hired"), "", "s-hired") +
    tile("Response rate", `${rate}%`, applied ? `${heard} of ${applied} moved past applied` : "no applications yet");
}

function jobCard(j) {
  const applied = j.appliedAt ? `Applied ${fmtDay(j.appliedAt)}` : `Added ${fmtDay(j.createdAt)}`;
  const upd = daysAgo(lastUpdate(j));
  const stale = j.status === "applied" && daysAgo(j.appliedAt) >= 14;
  return `<article class="job-card" data-job="${esc(j.id)}">
    <div class="job-co">${esc(j.company || "Company")}</div>
    <div class="job-title">${esc(j.title || "Role")}</div>
    ${j.location ? `<div class="meta">${esc(j.location)}</div>` : ""}
    ${j.salary ? `<div class="meta">${esc(j.salary)}</div>` : ""}
    <div class="meta">${esc(applied)}${upd != null && upd > 0 && j.status !== "saved" ? ` · updated ${esc(ago(upd))}` : ""}</div>
    ${stale ? `<div class="nudge">No word in 2+ weeks. Time to follow up?</div>` : ""}
    ${j.notes ? `<div class="job-notes">${esc(j.notes.slice(0, 140))}${j.notes.length > 140 ? "…" : ""}</div>` : ""}
    <div class="job-actions">
      ${stageSelect(j)}
      ${safeHref(j.url) ? `<a href="${safeHref(j.url)}" target="_blank" rel="noopener noreferrer" title="Open posting">Posting</a>` : ""}
      ${j.historyId ? `<button class="link" data-open-history="${esc(j.historyId)}">Resume</button>` : ""}
      <button class="link" data-edit-job="${esc(j.id)}">Edit</button>
    </div>
  </article>`;
}

function renderBoard(jobs) {
  $("#tracker-board").innerHTML = STAGES.map((s) => {
    const col = jobs
      .filter((j) => j.status === s.id)
      .sort((a, b) => lastUpdate(b).localeCompare(lastUpdate(a)));
    return `<section class="col col-${s.id}">
      <header><span class="dot"></span>${esc(s.label)} <span class="count">${col.length}</span></header>
      <div class="col-body">${col.map(jobCard).join("") || `<p class="empty">${s.id === "saved" ? "Save leads or add jobs you want to apply to." : "Nothing here yet."}</p>`}</div>
    </section>`;
  }).join("");
}

function renderList(jobs) {
  const rows = [...jobs]
    .sort((a, b) => RANK[a.status] - RANK[b.status] || lastUpdate(b).localeCompare(lastUpdate(a)))
    .map(
      (j) => `<tr data-job="${esc(j.id)}">
        <td><b>${esc(j.company)}</b></td>
        <td>${safeHref(j.url) ? `<a href="${safeHref(j.url)}" target="_blank" rel="noopener noreferrer">${esc(j.title)}</a>` : esc(j.title)}</td>
        <td>${stageSelect(j)}</td>
        <td>${esc(fmtDay(j.appliedAt))}</td>
        <td>${esc(ago(daysAgo(lastUpdate(j))))}</td>
        <td>${esc(j.location)}</td>
        <td class="right">${j.historyId ? `<button class="link" data-open-history="${esc(j.historyId)}">Resume</button>` : ""}<button class="link" data-edit-job="${esc(j.id)}">Edit</button></td>
      </tr>`
    )
    .join("");
  $("#tracker-list").innerHTML = jobs.length
    ? `<div class="card table-card"><table class="jobs-table">
        <thead><tr><th>Company</th><th>Role</th><th>Stage</th><th>Applied</th><th>Last update</th><th>Location</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>`
    : `<p class="hint">No jobs yet. Click <b>+ Add job</b>, or save one from <a href="#" data-go="leads">Leads</a>.</p>`;
}

export function renderTracker() {
  if (!$("#tracker-board")) return;
  const jobs = filteredJobs();
  renderStats();
  renderBoard(jobs);
  renderList(jobs);
  $("#tracker-board").classList.toggle("hidden", layout !== "board");
  $("#tracker-list").classList.toggle("hidden", layout !== "list");
}

// ---------------- tracker: form ----------------

function openForm(job = null) {
  editingId = job?.id || null;
  $("#job-form-title").textContent = job ? "Edit job" : "Add a job";
  $("#jf-company").value = job?.company || "";
  $("#jf-title").value = job?.title || "";
  $("#jf-url").value = job?.url || "";
  $("#jf-location").value = job?.location || "";
  $("#jf-status").value = job?.status || "applied";
  $("#jf-applied").value = job?.appliedAt || (job ? "" : today());
  $("#jf-salary").value = job?.salary || "";
  $("#jf-notes").value = job?.notes || "";
  $("#jf-delete").classList.toggle("hidden", !job);
  $("#job-form").classList.remove("hidden");
  $("#jf-company").focus();
}
const closeForm = () => {
  editingId = null;
  $("#job-form").classList.add("hidden");
};

function wireTracker() {
  $("#jf-status").innerHTML = STAGES.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join("");
  $("#btn-add-job").addEventListener("click", () => openForm());
  $("#jf-cancel").addEventListener("click", closeForm);
  $("#job-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const fields = {
      company: $("#jf-company").value,
      title: $("#jf-title").value,
      url: $("#jf-url").value.trim(),
      location: $("#jf-location").value,
      status: $("#jf-status").value,
      appliedAt: $("#jf-applied").value,
      salary: $("#jf-salary").value,
      notes: $("#jf-notes").value,
    };
    if (editingId) {
      const id = editingId;
      store.update((s) => {
        const i = s.jobs.findIndex((j) => j.id === id);
        if (i < 0) return;
        const old = s.jobs[i];
        const events = old.status === fields.status ? old.events : [...old.events, { status: fields.status, at: new Date().toISOString() }];
        s.jobs[i] = store.cleanJob({ ...old, ...fields, events });
      });
    } else {
      addJob(fields);
    }
    closeForm();
    renderTracker();
  });
  let delArmed = false;
  $("#jf-delete").addEventListener("click", (e) => {
    if (!delArmed) {
      delArmed = true;
      e.target.textContent = "Click again to delete";
      setTimeout(() => ((delArmed = false), (e.target.textContent = "Delete job")), 4000);
      return;
    }
    delArmed = false;
    e.target.textContent = "Delete job";
    const id = editingId;
    store.update((s) => (s.jobs = s.jobs.filter((j) => j.id !== id)));
    closeForm();
    renderTracker();
    renderLeads();
  });

  $$("[data-layout]").forEach((b) =>
    b.addEventListener("click", () => {
      layout = b.dataset.layout;
      $$("[data-layout]").forEach((x) => x.classList.toggle("active", x === b));
      renderTracker();
    })
  );
  $("#tracker-search").addEventListener("input", renderTracker);

  const view = $("#view-tracker");
  view.addEventListener("change", (e) => {
    const id = e.target.dataset.stage;
    if (id) setStage(id, e.target.value);
  });
  view.addEventListener("click", (e) => {
    const edit = e.target.dataset.editJob;
    if (edit) openForm(store.get().jobs.find((j) => j.id === edit));
    const hist = e.target.dataset.openHistory;
    if (hist) document.dispatchEvent(new CustomEvent("hyr:open-history", { detail: hist }));
  });
}

// ---------------- leads ----------------

let running = false;

function setLeadsStatus(msg, isError = false) {
  const el = $("#leads-status");
  el.classList.toggle("hidden", !msg);
  el.classList.toggle("error", isError);
  el.textContent = msg || "";
}

function trackedLead(id) {
  return store.get().jobs.find((j) => j.leadId === id);
}

export async function runLeads({ force = false } = {}) {
  const s = store.get();
  const L = s.leads;
  if (running) return;
  if (!L.boards.length) {
    if (force) setLeadsStatus("Follow at least one company below to get daily leads.", true);
    return;
  }
  const day = today();
  const already = L.items.filter((x) => x.addedOn === day).length;
  if (!force && L.lastRun === day) return;
  const want = L.perDay - (L.lastRun === day ? already : 0);
  if (want <= 0) {
    setLeadsStatus(`You already have today's ${L.perDay} leads. Raise the daily number for more, or check again tomorrow.`);
    return;
  }
  running = true;
  $("#btn-leads-refresh").disabled = true;
  setLeadsStatus(`Checking ${L.boards.length} job board${L.boards.length === 1 ? "" : "s"}...`);
  try {
    const { leads, errors, totalOpen, matched } = await findLeads({
      boards: L.boards,
      keywords: L.keywords,
      locations: L.locations,
      onlyMatches: L.onlyMatches,
      skills: s.skills,
      seen: L.seen,
      limit: want,
      onProgress: (done, total) => setLeadsStatus(`Checking job boards... ${done} of ${total}`),
    });
    store.update((st) => {
      const cutoff = Date.now() - 14 * 864e5;
      // Keep two weeks of leads you haven't acted on.
      st.leads.items = [
        ...leads.map((x) => ({ ...x, addedOn: day })),
        ...st.leads.items.filter((x) => Date.parse(`${x.addedOn}T12:00:00`) >= cutoff),
      ].slice(0, 1500);
      st.leads.seen = [...st.leads.seen, ...leads.map((x) => x.id)].slice(-8000);
      st.leads.lastRun = day;
    });
    const parts = [
      leads.length
        ? `Found ${leads.length} new lead${leads.length === 1 ? "" : "s"}.`
        : `No new jobs today${matched ? "" : totalOpen ? " that match your roles and locations (try fewer or broader keywords)" : ""}.`,
    ];
    if (leads.length < want && leads.length) parts.push(`That's every new match right now; follow more companies to reach ${L.perDay} a day.`);
    if (errors.length) parts.push(`Couldn't read: ${errors.join("; ")}.`);
    setLeadsStatus(parts.join(" "), errors.length > 0 && !leads.length);
  } catch (err) {
    setLeadsStatus(`Couldn't check for leads: ${err.message}`, true);
  } finally {
    running = false;
    $("#btn-leads-refresh").disabled = false;
    renderLeads();
  }
}

function leadRow(x) {
  const t = trackedLead(x.id);
  const posted = x.posted ? `posted ${ago(daysAgo(x.posted))}` : "";
  return `<li class="lead ${t ? "is-tracked" : ""}" data-lead="${esc(x.id)}">
    <div class="lead-main">
      <div class="lead-title"><a href="${safeHref(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a></div>
      <div class="meta"><b>${esc(x.company)}</b>${x.location ? ` · ${esc(x.location)}` : ""}${x.team ? ` · ${esc(x.team)}` : ""}${posted ? ` · ${esc(posted)}` : ""} · via ${esc(sourceLabel(x.source))}</div>
    </div>
    <div class="lead-actions">
      ${
        t
          ? `<span class="pill stage-${esc(t.status)}">${esc(stageLabel(t.status))}</span>`
          : `<button data-lead-save="${esc(x.id)}">Save</button>
             <button data-lead-applied="${esc(x.id)}">Applied</button>
             <button data-lead-tailor="${esc(x.id)}" class="primary small">Tailor resume</button>
             <button data-lead-hide="${esc(x.id)}" class="x" title="Not for me" aria-label="Not for me">✕</button>`
      }
    </div>
  </li>`;
}

export function renderLeads() {
  if (!$("#leads-list")) return;
  const L = store.get().leads;
  const day = today();

  $("#leads-count").innerHTML = store.LEAD_COUNTS.map(
    (n) => `<button class="seg-btn ${n === L.perDay ? "active" : ""}" data-per-day="${n}">${n}</button>`
  ).join("");

  const todays = L.items.filter((x) => x.addedOn === day);
  const fresh = todays.filter((x) => !trackedLead(x.id)).length;
  const badge = $("#leads-badge");
  badge.textContent = fresh;
  badge.classList.toggle("hidden", !fresh);

  $("#leads-meta").textContent = L.boards.length
    ? `${L.perDay} fresh openings a day from ${L.boards.length} compan${L.boards.length === 1 ? "y" : "ies"} you follow` +
      (L.lastRun ? ` · last checked ${L.lastRun === day ? "today" : fmtDay(L.lastRun)}` : "") +
      ". New leads arrive the first time you open HYR each day."
    : "Follow a few companies on the right and HYR brings you new openings every day.";

  const groups = new Map();
  for (const x of L.items) {
    if (!groups.has(x.addedOn)) groups.set(x.addedOn, []);
    groups.get(x.addedOn).push(x);
  }
  $("#leads-list").innerHTML = L.items.length
    ? [...groups.entries()]
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(
          ([d, items]) => `<div class="card leads-day">
            <h2>${d === day ? "Today" : esc(fmtDay(d))} <span class="count">${items.length}</span></h2>
            <ul class="leads">${items.map(leadRow).join("")}</ul>
          </div>`
        )
        .join("")
    : `<div class="card empty-state"><h2>No leads yet</h2><p class="hint">Add your target roles and follow a few companies. HYR checks their job boards once a day and keeps the best ${L.perDay} new matches here.</p></div>`;

  $("#board-list").innerHTML = L.boards.length
    ? L.boards
        .map(
          (b, i) => `<li><span class="grow"><b>${esc(b.name || b.slug)}</b> <span class="meta">${esc(sourceLabel(b.type))} · ${esc(b.slug)}</span></span>
            <button data-unfollow="${i}">Remove</button></li>`
        )
        .join("")
    : `<li class="meta">No companies yet.</li>`;
}

function wireLeads() {
  const L = () => store.get().leads;
  $("#leads-keywords").addEventListener("change", (e) => store.update((s) => (s.leads.keywords = e.target.value.slice(0, 1000))));
  $("#leads-locations").addEventListener("change", (e) => store.update((s) => (s.leads.locations = e.target.value.slice(0, 500))));
  $("#leads-only").addEventListener("change", (e) => store.update((s) => (s.leads.onlyMatches = e.target.checked)));

  $("#leads-count").addEventListener("click", (e) => {
    const n = Number(e.target.dataset.perDay);
    if (!store.LEAD_COUNTS.includes(n)) return;
    store.update((s) => (s.leads.perDay = n));
    renderLeads();
    if (L().lastRun === today() && L().items.filter((x) => x.addedOn === today()).length < n)
      setLeadsStatus(`Set to ${n} a day. Click "Check now" to top up today's list, or it applies from tomorrow.`);
  });
  $("#btn-leads-refresh").addEventListener("click", () => runLeads({ force: true }));

  const addBoard = () => {
    const err = $("#board-error");
    const parsed = parseBoard($("#board-input").value);
    if (!parsed) {
      err.textContent = "That link isn't a Greenhouse, Lever or Ashby job board. Open one of the company's job postings and copy that link.";
      err.classList.remove("hidden");
      return;
    }
    err.classList.add("hidden");
    const name = $("#board-name").value.trim().slice(0, 120) || parsed.slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    store.update((s) => {
      if (!s.leads.boards.some((b) => b.type === parsed.type && b.slug.toLowerCase() === parsed.slug.toLowerCase()))
        s.leads.boards.push({ ...parsed, name });
    });
    $("#board-input").value = "";
    $("#board-name").value = "";
    renderLeads();
  };
  $("#btn-add-board").addEventListener("click", addBoard);
  $("#board-input").addEventListener("keydown", (e) => e.key === "Enter" && addBoard());
  $("#board-list").addEventListener("click", (e) => {
    const i = e.target.dataset.unfollow;
    if (i == null) return;
    store.update((s) => s.leads.boards.splice(Number(i), 1));
    renderLeads();
  });

  $("#leads-list").addEventListener("click", (e) => {
    const d = e.target.dataset;
    const id = d.leadSave || d.leadApplied || d.leadTailor || d.leadHide;
    if (!id) return;
    const lead = L().items.find((x) => x.id === id);
    if (!lead) return;
    const fields = { company: lead.company, title: lead.title, url: lead.url, location: lead.location, leadId: lead.id };
    if (d.leadSave) addJob({ ...fields, status: "saved" });
    if (d.leadApplied) addJob({ ...fields, status: "applied", appliedAt: today() });
    if (d.leadHide) {
      store.update((s) => (s.leads.items = s.leads.items.filter((x) => x.id !== id)));
      renderLeads();
    }
    if (d.leadTailor) {
      if (!trackedLead(id)) addJob({ ...fields, status: "saved" });
      document.dispatchEvent(new CustomEvent("hyr:tailor-url", { detail: lead.url }));
    }
  });
}

// Re-reads saved settings into the page (after start, import or wipe).
export function refresh() {
  const L = store.get().leads;
  $("#leads-keywords").value = L.keywords;
  $("#leads-locations").value = L.locations;
  $("#leads-only").checked = L.onlyMatches;
  renderTracker();
  renderLeads();
}

export function init() {
  wireTracker();
  wireLeads();
  runLeads();
  // If HYR stays open past midnight, pick up the next day's leads.
  setInterval(() => runLeads(), 60 * 60 * 1000);
}
