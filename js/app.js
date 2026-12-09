import * as store from "./store.js";
import { loadRepos } from "./github.js";
import { fetchJobPosting, tailorResume, scoutJobs, scoreJobs, buildCandidateBlock } from "./claude.js";
import { sanitizeHtml } from "./sanitize.js";
import { bookmarkletHref, readImportedJob, blockingSite } from "./jobimport.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let current = null; // the history entry being shown

// ---------------- navigation ----------------

function show(view) {
  $$(".view").forEach((v) => v.classList.remove("active"));
  $(`#view-${view}`).classList.add("active");
  const tabView = view === "result" ? "tailor" : view;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === tabView));
  if (view === "tailor") refreshSetupWarning();
  if (view === "history") renderHistory();
  if (view === "jobs") renderJobs();
  window.scrollTo(0, 0);
}

$$(".tab").forEach((t) => t.addEventListener("click", () => show(t.dataset.view)));

$$(".subtab").forEach((t) =>
  t.addEventListener("click", () => {
    $$(".subtab").forEach((s) => s.classList.toggle("active", s === t));
    $$(".pane").forEach((p) => p.classList.toggle("active", p.id === `pane-${t.dataset.pane}`));
  })
);

// ---------------- setup warning ----------------

function refreshSetupWarning() {
  const s = store.get();
  const missing = [];
  if (!s.apiKey) missing.push('add your Anthropic API key in <a href="#" data-go="settings">Settings</a>');
  if (!s.docs.some((d) => d.enabled)) missing.push('upload your resume in <a href="#" data-go="profile">My profile</a>');
  const box = $("#setup-warning");
  box.classList.toggle("hidden", missing.length === 0);
  box.innerHTML = missing.length ? `Before you start, ${missing.join(" and ")}.` : "";

  const docs = s.docs.filter((d) => d.enabled).length;
  const repos = s.github.repos.filter((r) => r.enabled).length;
  $("#profile-summary").textContent =
    `Using ${docs} resume${docs === 1 ? "" : "s"}` +
    (repos ? ` and ${repos} GitHub repo${repos === 1 ? "" : "s"}` : "") +
    (s.extraNotes.trim() ? ", plus your extra notes." : ".");
}

document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-go]");
  if (go) {
    e.preventDefault();
    show(go.dataset.go);
  }
});

// ---------------- profile: resumes ----------------

function renderDocs() {
  const { docs } = store.get();
  $("#doc-list").innerHTML = docs.length
    ? docs
        .map(
          (d) => `<li>
            <label class="check grow"><input type="checkbox" data-toggle-doc="${esc(d.id)}" ${d.enabled ? "checked" : ""}>
              <span class="grow">${esc(d.name)} <span class="meta">${esc(String(d.text).length.toLocaleString())} characters</span></span></label>
            <button data-view-doc="${esc(d.id)}">View</button>
            <button data-del-doc="${esc(d.id)}">Remove</button>
          </li>`
        )
        .join("")
    : `<li class="meta">No resumes yet.</li>`;
}

$("#doc-list").addEventListener("click", (e) => {
  const del = e.target.dataset.delDoc;
  const view = e.target.dataset.viewDoc;
  if (del) {
    store.update((s) => (s.docs = s.docs.filter((d) => d.id !== del)));
    renderDocs();
  }
  if (view) {
    const doc = store.get().docs.find((d) => d.id === view);
    const w = window.open("", "_blank");
    if (w) {
      w.document.title = doc.name;
      w.document.body.innerHTML = `<pre style="white-space:pre-wrap;font:13px/1.45 ui-monospace,monospace;padding:16px">${esc(doc.text)}</pre>`;
    }
  }
});
$("#doc-list").addEventListener("change", (e) => {
  const id = e.target.dataset.toggleDoc;
  if (id) store.update((s) => (s.docs.find((d) => d.id === id).enabled = e.target.checked));
});

$("#resume-files").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  for (const file of files) {
    try {
      let text;
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const { pdfToText } = await import("./pdf.js");
        text = await pdfToText(await file.arrayBuffer());
      } else {
        text = await file.text();
      }
      if (!text.trim()) throw new Error("no readable text (it may be a scanned image)");
      store.update((s) =>
        s.docs.push({ id: store.uid(), name: file.name.replace(/\.(pdf|txt|md)$/i, ""), text: text.trim(), enabled: true })
      );
    } catch (err) {
      alertInline(`Couldn't read ${file.name}: ${err.message}`);
    }
  }
  e.target.value = "";
  renderDocs();
});

$("#btn-add-paste").addEventListener("click", () => {
  const text = $("#paste-text").value.trim();
  if (!text) return;
  const name = $("#paste-name").value.trim() || "Pasted resume";
  store.update((s) => s.docs.push({ id: store.uid(), name, text, enabled: true }));
  $("#paste-text").value = "";
  $("#paste-name").value = "";
  renderDocs();
});

function alertInline(msg) {
  const li = document.createElement("li");
  li.className = "meta";
  li.style.color = "var(--danger)";
  li.textContent = msg;
  $("#doc-list").prepend(li);
}

// ---------------- profile: GitHub ----------------

function renderRepos() {
  const { repos } = store.get().github;
  $("#repo-list").innerHTML = repos
    .map(
      (r) => `<li>
        <label class="check grow"><input type="checkbox" data-toggle-repo="${esc(r.name)}" ${r.enabled ? "checked" : ""}>
          <span class="grow"><a href="${/^https:\/\/github\.com\//.test(r.url) ? esc(r.url) : "#"}" target="_blank" rel="noopener noreferrer">${esc(r.name)}</a>
          <span class="meta">${esc(r.language || "")}${r.description ? " · " + esc(r.description) : ""}${r.readme ? " · has README" : " · no README"}</span></span></label>
      </li>`
    )
    .join("");
}

$("#repo-list").addEventListener("change", (e) => {
  const name = e.target.dataset.toggleRepo;
  if (name) store.update((s) => (s.github.repos.find((r) => r.name === name).enabled = e.target.checked));
});

$("#btn-gh").addEventListener("click", async () => {
  const user = $("#gh-user").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/.*$/, "");
  if (!user) return;
  const btn = $("#btn-gh");
  btn.disabled = true;
  btn.textContent = "Loading...";
  try {
    const includeForks = $("#gh-forks").checked;
    const repos = await loadRepos(user, { includeForks });
    store.update((s) => (s.github = { user, includeForks, repos, loadedAt: new Date().toISOString() }));
    $("#gh-user").value = user;
    renderRepos();
  } catch (err) {
    $("#repo-list").innerHTML = `<li class="meta" style="color:var(--danger)">${esc(err.message)}</li>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Load repos";
  }
});

$("#extra-notes").addEventListener("input", (e) => store.update((s) => (s.extraNotes = e.target.value)));

// ---------------- settings ----------------

$("#btn-save-key").addEventListener("click", () => {
  const key = $("#api-key").value.trim();
  store.update((s) => (s.apiKey = key));
  $("#btn-save-key").textContent = key ? "Saved" : "Save key";
  setTimeout(() => ($("#btn-save-key").textContent = "Save key"), 1500);
});
$("#btn-clear-key").addEventListener("click", () => {
  store.update((s) => (s.apiKey = ""));
  $("#api-key").value = "";
});
$("#model").addEventListener("change", (e) => store.update((s) => (s.model = e.target.value)));

$("#btn-export").addEventListener("click", () => {
  const blob = new Blob([store.exportJson()], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: `hyr-backup-${new Date().toISOString().slice(0, 10)}.json`,
  });
  a.click();
  URL.revokeObjectURL(a.href);
});
$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    store.importJson(await file.text());
    hydrate();
  } catch {
    $("#btn-export").insertAdjacentHTML("afterend", ` <span class="meta" style="color:var(--danger)">That file isn't an HYR backup.</span>`);
  }
  e.target.value = "";
});
let wipeArmed = false;
$("#btn-wipe").addEventListener("click", (e) => {
  if (!wipeArmed) {
    wipeArmed = true;
    e.target.textContent = "Click again to delete everything";
    setTimeout(() => {
      wipeArmed = false;
      e.target.textContent = "Delete everything";
    }, 4000);
    return;
  }
  store.wipe();
  wipeArmed = false;
  e.target.textContent = "Delete everything";
  hydrate();
});

// ---------------- tailoring ----------------

function setStatus(msg, isError = false) {
  const el = $("#status");
  el.classList.toggle("hidden", !msg);
  el.classList.toggle("error", isError);
  el.textContent = msg || "";
}

$("#btn-tailor").addEventListener("click", async () => {
  const s = store.get();
  const docs = s.docs.filter((d) => d.enabled);
  if (!s.apiKey) return setStatus("Add your Anthropic API key in Settings first.", true);
  if (!docs.length) return setStatus("Upload at least one resume in My profile first.", true);

  const url = $("#job-url").value.trim();
  let jobText = $("#job-text").value.trim();
  if (!url && !jobText) return setStatus("Paste a job link or the job description.", true);
  const blocker = !jobText && blockingSite(url);
  if (blocker) {
    $("#bookmarklet-help").open = true;
    return setStatus(
      `${blocker} blocks automatic reading, so HYR can't open this link. Open the job in your browser and click the Send to HYR button ` +
        "(setup steps are under the description box), or copy the description and paste it in the box. " +
        (blocker === "linkedin.com" ? "Tip: if the LinkedIn job says \"Apply on company website\", that company link usually works here." : ""),
      true
    );
  }

  const btn = $("#btn-tailor");
  btn.disabled = true;
  try {
    if (!jobText) {
      jobText = await fetchJobPosting({ apiKey: s.apiKey, model: s.model, url, onStatus: setStatus });
      $("#job-text").value = jobText; // so it can be reused or edited
    }
    const { result, usage, model } = await tailorResume({
      apiKey: s.apiKey,
      model: s.model,
      docs,
      repos: s.github.repos.filter((r) => r.enabled),
      extraNotes: s.extraNotes,
      githubUser: s.github.user,
      jobText,
      jobNotes: $("#job-notes").value,
      wantProjects: $("#opt-projects").checked,
      onStatus: setStatus,
    });
    const entry = {
      id: store.uid(),
      createdAt: new Date().toISOString(),
      jobTitle: result.job.title,
      company: result.job.company,
      jobUrl: url,
      jobText,
      model,
      usage,
      result,
    };
    store.update((st) => st.history.unshift(entry));
    setStatus("");
    openResult(entry);
  } catch (err) {
    setStatus(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------------- results ----------------

// Turn emails and web addresses in the contact line into links.
function linkify(text) {
  return text
    .split("|")
    .map((part) => {
      const t = part.trim();
      if (/^[^\s@]+@[^\s@]+\.[a-z]+$/i.test(t)) return `<a href="mailto:${esc(t)}">${esc(t)}</a>`;
      if (/^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t) && !/^\d/.test(t))
        return `<a href="${esc(/^https?:/.test(t) ? t : "https://" + t)}">${esc(t.replace(/^https?:\/\//, ""))}</a>`;
      return esc(t);
    })
    .join(" | ");
}

function renderResume(r) {
  const section = {
    experience: () =>
      r.experience.length
        ? `<h2>Experience</h2>` +
          r.experience
            .map(
              (x) => `<div class="entry-head"><span>${esc(x.title)} — ${esc(x.company)}${x.location ? ` | ${esc(x.location)}` : ""}</span><span class="when">${esc(x.dates)}</span></div>
                <ul>${x.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`
            )
            .join("")
        : "",
    projects: () =>
      r.projects.length
        ? `<h2>Projects</h2>` +
          r.projects
            .map(
              (p) => `<div class="entry-head"><span>${esc(p.name)}${p.context ? ` | <span style="font-weight:400">${esc(p.context)}</span>` : ""}</span><span class="when">${esc(p.dates)}</span></div>
                <ul>${p.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`
            )
            .join("")
        : "",
    education: () =>
      r.education.length
        ? `<h2>Education</h2>` +
          r.education
            .map(
              (ed) => `<div class="entry-head"><span>${esc(ed.school)} — <span style="font-weight:400">${esc(ed.degree)}${ed.location ? ` | ${esc(ed.location)}` : ""}</span></span><span class="when">${esc(ed.dates)}</span></div>`
            )
            .join("")
        : "",
  };
  const order = [...new Set([...(r.sections_order || []), "experience", "projects", "education"])];
  return `
    <h1>${esc(r.name)}</h1>
    <p class="contact">${linkify(r.contact_line)}</p>
    <h2>${esc(r.summary_heading || "Summary")}</h2>
    <p>${esc(r.summary)}</p>
    <h2>Skills</h2>
    <div class="skills">${r.skills.map((sk) => `<p><b>${esc(sk.category)}:</b> ${esc(sk.items)}</p>`).join("")}</div>
    ${order.map((k) => section[k]()).join("")}
    ${r.additional ? `<p style="margin-top:6px"><b>Additional:</b> ${esc(r.additional)}</p>` : ""}`;
}

function renderProjects(ideas) {
  if (!ideas?.length) return `<p class="hint">Project ideas were turned off for this run.</p>`;
  return (
    `<p class="hint">Projects you don't have yet that would show you can do this job's main work. Build one, then add its bullet to your resume with your real results.</p>` +
    ideas
      .map(
        (p) => `<div class="project">
          <h3>${esc(p.title)}</h3>
          <p>${esc(p.pitch)}</p>
          <p><b>Why it helps:</b> ${esc(p.why_it_helps)}</p>
          <div class="tags">${p.responsibilities_covered.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</div>
          <p class="hint"><b>Stack:</b> ${esc(p.stack.join(", "))} · <b>Time:</b> ${esc(p.time_estimate)} (${esc(p.difficulty)})</p>
          <ol>${p.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
          <div class="bullet-preview"><b>Resume bullet once it's done:</b><br>${esc(p.resume_bullet_after_done)}</div>
        </div>`
      )
      .join("")
  );
}

function renderMatch(job, m) {
  return `<div class="card">
      <h2>${esc(job.title)} at ${esc(job.company)}</h2>
      <p class="hint">${esc(job.location)}</p>
      <p><b>Estimated match:</b> ${esc(Number(m.score) || 0)}/100</p>
      <h3>What the job wants most</h3>
      <ul>${job.top_requirements.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
      <h3>Your resume now shows</h3>
      <div class="tags">${m.covered.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</div>
      <h3>Gaps (not in your background yet)</h3>
      <div class="tags">${m.gaps.length ? m.gaps.map((x) => `<span class="tag miss">${esc(x)}</span>`).join("") : '<span class="hint">None found.</span>'}</div>
      <h3>Keywords added from the posting</h3>
      <div class="tags">${m.keywords_added.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</div>
    </div>`;
}

function openResult(entry) {
  current = entry;
  const { result } = entry;
  $("#result-title").textContent = `${result.job.title} · ${result.job.company}`;
  const cost = estimateCost(entry);
  $("#result-meta").textContent =
    `Tailored ${new Date(entry.createdAt).toLocaleString()}` + (cost ? ` · about $${cost.toFixed(2)} in API usage` : "");
  $("#resume").innerHTML = entry.editedHtml ? sanitizeHtml(entry.editedHtml) : renderResume(result.resume);
  $("#pane-projects").innerHTML = renderProjects(result.project_ideas);
  $("#pane-match").innerHTML = renderMatch(result.job, result.match);
  $("#pane-changes").innerHTML = `<div class="card"><h2>What changed</h2><ul>${result.changes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>`;
  $$(".subtab").forEach((s, i) => s.classList.toggle("active", i === 0));
  $$(".pane").forEach((p, i) => p.classList.toggle("active", i === 0));
  show("result");
  document.title = `${result.resume.name} – ${result.job.company}`;
}

const PRICES = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
function estimateCost({ usage, model }) {
  const p = Object.entries(PRICES).find(([k]) => model?.startsWith(k))?.[1];
  if (!p || !usage) return null;
  const input =
    (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * 0.1;
  return (input * p[0] + (usage.output_tokens || 0) * p[1]) / 1e6;
}

// Keep manual edits to the resume.
$("#resume").addEventListener("input", () => {
  if (!current) return;
  const html = sanitizeHtml($("#resume").innerHTML);
  store.update((s) => {
    const h = s.history.find((x) => x.id === current.id);
    if (h) h.editedHtml = html;
  });
  current.editedHtml = html;
});

$("#btn-print").addEventListener("click", () => window.print());
$("#btn-back").addEventListener("click", () => {
  setImportNote("");
  current = null;
  document.title = "HYR: tailor your resume to any job";
  $("#job-url").value = "";
  $("#job-text").value = "";
  $("#job-notes").value = "";
  show("tailor");
});
$("#btn-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("#resume").innerText);
  $("#btn-copy").textContent = "Copied";
  setTimeout(() => ($("#btn-copy").textContent = "Copy as text"), 1500);
});

// ---------------- history ----------------

function renderHistory() {
  const { history } = store.get();
  $("#history-list").innerHTML = history.length
    ? history
        .map(
          (h) => `<li>
            <span class="grow">${esc(h.jobTitle)} · ${esc(h.company)} <span class="meta">${new Date(h.createdAt).toLocaleDateString()}</span></span>
            <button data-open="${esc(h.id)}">Open</button>
            <button data-reuse="${esc(h.id)}">Re-run</button>
            <button data-del="${esc(h.id)}">Delete</button>
          </li>`
        )
        .join("")
    : `<li class="meta">Nothing yet. Tailored resumes show up here.</li>`;
}

$("#history-list").addEventListener("click", (e) => {
  const { open, reuse, del } = e.target.dataset;
  const find = (id) => store.get().history.find((h) => h.id === id);
  if (open) openResult(find(open));
  if (reuse) {
    const h = find(reuse);
    $("#job-url").value = h.jobUrl || "";
    $("#job-text").value = h.jobText || "";
    show("tailor");
  }
  if (del) {
    store.update((s) => (s.history = s.history.filter((h) => h.id !== del)));
    renderHistory();
  }
});


// ---------------- jobs: daily finder ----------------

let jobFilter = "new";
let jobSearchRunning = false;

const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");
// One key per posting, so the same job found twice isn't listed twice.
function jobKey(j) {
  const url = safeUrl(j.url);
  if (url) {
    try {
      const u = new URL(url);
      return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "")).toLowerCase();
    } catch {}
  }
  return `${j.company}|${j.title}`.toLowerCase().replace(/\s+/g, " ").trim();
}

function hydrateJobPrefs() {
  const p = store.get().jobs.prefs;
  $("#jobs-roles").value = p.roles;
  $("#jobs-locations").value = p.locations;
  $("#jobs-level").value = p.level;
  $("#jobs-per-run").value = String(p.perRun);
  $("#jobs-exclude").value = p.exclude;
  $("#jobs-auto").checked = p.autoDaily;
}

const prefFields = [
  ["#jobs-roles", "roles", (v) => v],
  ["#jobs-locations", "locations", (v) => v],
  ["#jobs-level", "level", (v) => v],
  ["#jobs-per-run", "perRun", (v) => Number(v)],
  ["#jobs-exclude", "exclude", (v) => v],
];
for (const [sel, key, conv] of prefFields) {
  $(sel).addEventListener(sel.includes("level") || sel.includes("per-run") ? "change" : "input", (e) =>
    store.update((s) => (s.jobs.prefs[key] = conv(e.target.value)))
  );
}
$("#jobs-auto").addEventListener("change", (e) => store.update((s) => (s.jobs.prefs.autoDaily = e.target.checked)));

function setJobsStatus(msg, isError = false) {
  const el = $("#jobs-status");
  el.classList.toggle("hidden", !msg);
  el.classList.toggle("error", isError);
  el.textContent = msg || "";
}

function updateJobsBadge() {
  const n = store.get().jobs.items.filter((j) => j.status === "new").length;
  const b = $("#jobs-badge");
  b.classList.toggle("hidden", n === 0);
  b.textContent = n;
}

async function runJobSearch({ auto = false } = {}) {
  if (jobSearchRunning) return;
  const s = store.get();
  const docs = s.docs.filter((d) => d.enabled);
  if (!s.apiKey) return setJobsStatus("Add your Anthropic API key in Settings first.", true);
  if (!docs.length) return setJobsStatus("Upload at least one resume in My profile first.", true);

  jobSearchRunning = true;
  $("#btn-find-jobs").disabled = true;
  try {
    const candidate = buildCandidateBlock({
      docs,
      repos: s.github.repos.filter((r) => r.enabled),
      extraNotes: s.extraNotes,
      githubUser: s.github.user,
    });
    const prefs = s.jobs.prefs;
    const seenUrls = s.jobs.items.map((j) => j.url).filter(Boolean);
    const findings = await scoutJobs({ apiKey: s.apiKey, model: s.model, candidate, prefs, seenUrls, onStatus: setJobsStatus });
    if (!findings) throw new Error("The search came back empty. Try again, or widen your target roles or locations.");
    const { jobs } = await scoreJobs({
      apiKey: s.apiKey,
      model: s.model,
      candidate,
      findings,
      prefs,
      resumeNames: docs.map((d) => d.name),
      onStatus: setJobsStatus,
    });

    const known = new Set(store.get().jobs.items.map((j) => j.key));
    const now = new Date().toISOString();
    const fresh = [];
    for (const j of jobs) {
      if (!safeUrl(j.url)) continue;
      const key = jobKey(j);
      if (known.has(key)) continue;
      known.add(key);
      fresh.push({
        id: store.uid(),
        key,
        foundAt: now,
        title: j.title,
        company: j.company,
        location: j.location,
        pay: j.pay,
        posted: j.posted,
        url: j.url,
        summary: j.summary,
        fit: Math.min(100, Math.max(0, Math.round(Number(j.fit_score) || 0))),
        why: j.why_it_fits,
        gaps: j.gaps || [],
        resume: j.best_resume,
        status: "new",
      });
    }
    store.update((st) => {
      st.jobs.items = [...fresh, ...st.jobs.items].slice(0, 500);
      st.jobs.lastRun = now;
    });
    setJobsStatus(
      fresh.length
        ? `${auto ? "Today's search found" : "Found"} ${fresh.length} new posting${fresh.length === 1 ? "" : "s"}. Check each one is still open before you apply.`
        : "No new postings this time. Everything found was already in your list."
    );
    jobFilter = "new";
    renderJobs();
  } catch (err) {
    setJobsStatus(err.message, true);
  } finally {
    jobSearchRunning = false;
    $("#btn-find-jobs").disabled = false;
  }
}

$("#btn-find-jobs").addEventListener("click", () => runJobSearch());

$$("#jobs-filter .subtab").forEach((t) =>
  t.addEventListener("click", () => {
    jobFilter = t.dataset.filter;
    renderJobs();
  })
);

function renderJobs() {
  const { items, lastRun } = store.get().jobs;
  $$("#jobs-filter .subtab").forEach((t) => {
    const n = items.filter((j) => j.status === t.dataset.filter).length;
    t.classList.toggle("active", t.dataset.filter === jobFilter);
    t.textContent = `${t.dataset.filter[0].toUpperCase()}${t.dataset.filter.slice(1)}${n ? ` (${n})` : ""}`;
  });
  $("#jobs-last-run").textContent = lastRun ? `Last search: ${new Date(lastRun).toLocaleString()}` : "";
  updateJobsBadge();

  const shown = items.filter((j) => j.status === jobFilter);
  if (!shown.length) {
    $("#jobs-list").innerHTML = `<p class="hint">${
      jobFilter === "new" ? "No new postings. Click Find jobs now, or turn on the daily search." : `Nothing ${jobFilter} yet.`
    }</p>`;
    return;
  }
  let lastDay = "";
  $("#jobs-list").innerHTML = shown
    .map((j) => {
      const day = new Date(j.foundAt).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
      const header = day !== lastDay ? `<div class="jobs-day">Found ${esc(day)}</div>` : "";
      lastDay = day;
      const fitClass = j.fit >= 70 ? "" : j.fit >= 50 ? "mid" : "low";
      const url = safeUrl(j.url);
      const btn = (action, label) => `<button data-job="${esc(j.id)}" data-job-action="${action}">${label}</button>`;
      return `${header}<div class="job">
        <div class="job-head">
          <div>
            <h3>${esc(j.title)} · ${esc(j.company)}</h3>
            <div class="meta">${[j.location, j.pay, j.posted && `posted ${j.posted}`].filter(Boolean).map(esc).join(" · ")}</div>
          </div>
          <span class="fit ${fitClass}" title="How well your background fits">${esc(j.fit)}% fit</span>
        </div>
        ${j.summary ? `<p>${esc(j.summary)}</p>` : ""}
        ${j.why ? `<p><b>Why you:</b> ${esc(j.why)}</p>` : ""}
        ${j.gaps?.length ? `<div class="tags">${j.gaps.map((g) => `<span class="tag miss">${esc(g)}</span>`).join("")}</div>` : ""}
        ${j.resume ? `<p class="meta">Best resume to start from: ${esc(j.resume)}</p>` : ""}
        <div class="actions">
          ${url ? `<a class="button" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open posting</a>` : ""}
          ${btn("tailor", "Tailor my resume")}
          ${j.status !== "saved" ? btn("saved", "Save") : ""}
          ${j.status !== "applied" ? btn("applied", "Mark applied") : ""}
          ${j.status !== "hidden" ? btn("hidden", "Hide") : btn("new", "Move back to New")}
        </div>
      </div>`;
    })
    .join("");
}

$("#jobs-list").addEventListener("click", (e) => {
  const id = e.target.dataset.job;
  const action = e.target.dataset.jobAction;
  if (!id || !action) return;
  const job = store.get().jobs.items.find((j) => j.id === id);
  if (!job) return;
  if (action === "tailor") {
    current = null;
    $("#job-url").value = safeUrl(job.url);
    $("#job-text").value = "";
    $("#job-notes").value = job.resume ? `Start from my "${job.resume}" resume.` : "";
    setStatus("");
    setImportNote(`Loaded ${job.title} at ${job.company} from your job list. Click "Tailor my resume" to continue.`);
    if (job.status === "new") store.update((s) => (s.jobs.items.find((j) => j.id === id).status = "saved"));
    show("tailor");
    return;
  }
  store.update((s) => (s.jobs.items.find((j) => j.id === id).status = action));
  renderJobs();
});

$("#btn-jobs-csv").addEventListener("click", () => {
  const cols = ["status", "fit", "title", "company", "location", "pay", "posted", "url", "resume", "why", "foundAt"];
  // Quote every field, and keep spreadsheets from reading a field as a formula.
  const cell = (v) => {
    let t = Array.isArray(v) ? v.join("; ") : String(v ?? "");
    if (/^[=+\-@]/.test(t)) t = "'" + t;
    return `"${t.replace(/"/g, '""')}"`;
  };
  const rows = [cols.join(","), ...store.get().jobs.items.map((j) => cols.map((c) => cell(j[c])).join(","))];
  const blob = new Blob([rows.join("\n")], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: `hyr-jobs-${new Date().toISOString().slice(0, 10)}.csv`,
  });
  a.click();
  URL.revokeObjectURL(a.href);
});

// Once a day: the first time HYR is opened on a new day, if the person turned it on.
function maybeRunDailySearch() {
  const s = store.get();
  if (!s.jobs.prefs.autoDaily || !s.apiKey || !s.docs.some((d) => d.enabled)) return;
  const last = s.jobs.lastRun ? new Date(s.jobs.lastRun).toDateString() : "";
  if (last === new Date().toDateString()) return;
  runJobSearch({ auto: true });
}

// ---------------- start ----------------

function hydrate() {
  const s = store.get();
  $("#api-key").value = s.apiKey;
  $("#model").value = s.model;
  $("#gh-user").value = s.github.user;
  $("#gh-forks").checked = s.github.includeForks;
  $("#extra-notes").value = s.extraNotes;
  renderDocs();
  renderRepos();
  refreshSetupWarning();
  hydrateJobPrefs();
  renderJobs();
}

// ---------------- getting job text in ----------------

function setImportNote(msg) {
  const el = $("#import-note");
  el.classList.toggle("hidden", !msg);
  el.textContent = msg || "";
}

const bm = $("#bookmarklet");
bm.href = bookmarkletHref();
bm.addEventListener("click", (e) => {
  e.preventDefault();
  bm.textContent = "Drag me to your bookmarks bar";
  setTimeout(() => (bm.textContent = "Send to HYR"), 2500);
});
$("#btn-copy-bookmarklet").addEventListener("click", async () => {
  await navigator.clipboard.writeText(bookmarkletHref());
  $("#btn-copy-bookmarklet").textContent = "Copied";
  setTimeout(() => ($("#btn-copy-bookmarklet").textContent = "Copy the button's code"), 1500);
});

$("#btn-paste").addEventListener("click", async () => {
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) return setImportNote("Your clipboard is empty. Copy the job description first.");
    $("#job-text").value = text.slice(0, 30000);
    setImportNote("");
  } catch {
    setImportNote("Your browser didn't allow reading the clipboard. Click in the box and press Ctrl+V (Cmd+V on a Mac).");
  }
});

function applyImportedJob() {
  const job = readImportedJob();
  if (!job) return;
  current = null;
  $("#job-text").value = job.text;
  $("#job-url").value = job.url;
  $("#job-notes").value = "";
  setStatus("");
  setImportNote(
    `Job copied from ${job.host || "the page you were viewing"}. Check that the text below is the full description, then click "Tailor my resume".`
  );
}

window.addEventListener("hashchange", () => {
  if (location.hash.includes("job=")) {
    applyImportedJob();
    show("tailor");
  }
});

hydrate();
applyImportedJob();
show("tailor");
maybeRunDailySearch();
