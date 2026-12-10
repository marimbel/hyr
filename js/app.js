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
  if (view === "tracker") renderTracker();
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
        ? `<h2>EXPERIENCE</h2>` +
          r.experience
            .map(
              (x) => `<div class="entry-head"><span>${esc(x.title)} | ${esc(x.company)}${x.location ? ` | ${esc(x.location)}` : ""}${x.dates ? `<span class="when"> | ${esc(x.dates)}</span>` : ""}</span></div>
                <ul>${x.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`
            )
            .join("")
        : "",
    projects: () =>
      r.projects.length
        ? `<h2>PROJECTS</h2>` +
          r.projects
            .map(
              (p) => `<div class="entry-head"><span>${esc(p.name)}${p.context ? ` | <span style="font-weight:400">${esc(p.context)}</span>` : ""}${p.dates ? `<span class="when"> | ${esc(p.dates)}</span>` : ""}</span></div>
                <ul>${p.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`
            )
            .join("")
        : "",
    education: () =>
      r.education.length
        ? `<h2>EDUCATION</h2>` +
          r.education
            .map(
              (ed) => `<div class="entry-head"><span>${esc(ed.school)} | <span style="font-weight:400">${esc(ed.degree)}${ed.location ? ` | ${esc(ed.location)}` : ""}</span>${ed.dates ? `<span class="when"> | ${esc(ed.dates)}</span>` : ""}</span></div>`
            )
            .join("")
        : "",
  };
  const order = [...new Set([...(r.sections_order || []), "experience", "projects", "education"])];
  return `
    <h1>${esc(r.name)}</h1>
    <p class="contact">${linkify(r.contact_line)}</p>
    <h2>SUMMARY</h2>
    <p>${esc(r.summary)}</p>
    <h2>SKILLS</h2>
    <div class="skills">${r.skills.map((sk) => `<p><b>${esc(sk.category)}:</b> ${esc(sk.items)}</p>`).join("")}</div>
    ${order.map((k) => section[k]()).join("")}
    ${r.additional ? `<h2>ADDITIONAL INFORMATION</h2><p>${esc(r.additional)}</p>` : ""}`;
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

// The PDF's file name comes from the page title, and ATS uploads read it: use "First-Last-Resume-Company".
function resumeFileName() {
  const r = current?.result;
  const part = (t) => String(t || "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-");
  return [part(r?.resume?.name), "Resume", part(r?.job?.company)].filter(Boolean).join("-") || "Resume";
}
$("#btn-print").addEventListener("click", () => {
  const before = document.title;
  document.title = resumeFileName();
  window.addEventListener("afterprint", () => (document.title = before), { once: true });
  window.print();
});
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
    const seenUrls = [...s.jobs.items.map((j) => j.url), ...s.tracker.map((t) => t.url)].filter(Boolean);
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

    const known = new Set([...store.get().jobs.items.map((j) => j.key), ...store.get().tracker.map((t) => t.key)]);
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
      const tracked = store.get().tracker.find((t) => t.key === j.key);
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
        ${tracked ? `<p><span class="st st-${esc(tracked.status)}">In your tracker: ${esc(statusLabel(tracked.status))}</span></p>` : ""}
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
    upsertTracker(jobToTracker(job), "applying");
    show("tailor");
    return;
  }
  store.update((s) => (s.jobs.items.find((j) => j.id === id).status = action));
  if (action === "saved") upsertTracker(jobToTracker(job), "review");
  if (action === "applied") upsertTracker(jobToTracker(job), "applied");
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


// ---------------- tracker: applications ----------------

let trackerFilter = "all";
const statusLabel = (k) => (store.TRACKER_STATUSES.find(([key]) => key === k) || [k, k])[1];
const statusRank = (k) => store.TRACKER_STATUSES.findIndex(([key]) => key === k);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function jobToTracker(j) {
  return { company: j.company, role: j.title, location: j.location, pay: j.pay, resume: j.resume, why: j.why, url: j.url };
}

// Add a job, or move an existing one forward in the pipeline (never backward).
function upsertTracker(fields, status) {
  const key = jobKey({ url: fields.url, company: fields.company, title: fields.role });
  const now = new Date().toISOString();
  store.update((s) => {
    const existing = s.tracker.find((t) => t.key === key);
    if (existing) {
      if (statusRank(status) > statusRank(existing.status)) existing.status = status;
      for (const f of ["location", "pay", "resume", "why", "url"]) if (!existing[f] && fields[f]) existing[f] = fields[f];
      if (existing.status === "applied" && !existing.appliedAt) existing.appliedAt = today();
      existing.updatedAt = now;
    } else {
      s.tracker.unshift(
        store.sanitizeTrackerEntry({
          ...fields,
          id: store.uid(),
          key,
          status,
          appliedAt: statusRank(status) >= statusRank("applied") ? today() : "",
          addedAt: now,
          updatedAt: now,
        })
      );
    }
  });
}

function setTrackerStatus(msg, isError = false) {
  const el = $("#tracker-status");
  el.classList.toggle("hidden", !msg);
  el.classList.toggle("error", isError);
  el.textContent = msg || "";
}

function hydrateTrackerForm() {
  $("#ta-status").innerHTML = store.TRACKER_STATUSES.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("");
  $("#ta-resume-list").innerHTML = store.get().docs.map((d) => `<option value="${esc(d.name)}"></option>`).join("");
}

$$("#tracker-filter .subtab").forEach((t) =>
  t.addEventListener("click", () => {
    trackerFilter = t.dataset.filter;
    renderTracker();
  })
);
$("#tracker-search").addEventListener("input", () => renderTracker());

function renderTracker() {
  const all = store.get().tracker;
  const count = (k) => all.filter((t) => t.status === k).length;
  $$("#tracker-filter .subtab").forEach((t) => {
    const k = t.dataset.filter;
    const n = k === "all" ? all.length : count(k);
    t.classList.toggle("active", k === trackerFilter);
    t.textContent = `${k === "all" ? "All" : statusLabel(k)}${n ? ` (${n})` : ""}`;
  });
  const appliedTotal = all.filter((t) => statusRank(t.status) >= statusRank("applied") && t.status !== "closed").length + all.filter((t) => t.status === "closed" && t.appliedAt).length;
  $("#tracker-summary").innerHTML = all.length
    ? `<span class="tag">${all.length} tracked</span><span class="tag">${appliedTotal} applied</span><span class="tag">${count("interview")} interviewing</span><span class="tag">${count("offer")} offers</span>`
    : "";

  const q = $("#tracker-search").value.trim().toLowerCase();
  const shown = all
    .filter((t) => trackerFilter === "all" || t.status === trackerFilter)
    .filter((t) => !q || [t.company, t.role, t.location, t.notes, t.resume].join(" ").toLowerCase().includes(q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  if (!shown.length) {
    $("#tracker-list").innerHTML = `<p class="hint">${
      all.length ? "Nothing matches." : "No jobs yet. Save or mark jobs applied in the Jobs tab, import a CSV, or add one by hand below."
    }</p>`;
    return;
  }
  $("#tracker-list").innerHTML = shown
    .map((t) => {
      const url = safeUrl(t.url);
      const opts = store.TRACKER_STATUSES.map(([k, l]) => `<option value="${k}" ${k === t.status ? "selected" : ""}>${esc(l)}</option>`).join("");
      return `<div class="app">
        <div class="app-head">
          <div>
            <h3>${esc(t.role || "(no role)")} · ${esc(t.company || "(no company)")}</h3>
            <div class="meta">${[t.location, t.pay, t.resume && `Resume: ${t.resume}`].filter(Boolean).map(esc).join(" · ")}</div>
          </div>
          <span class="st st-${esc(t.status)}">${esc(statusLabel(t.status))}</span>
        </div>
        ${t.why ? `<p>${esc(t.why)}</p>` : ""}
        <div class="controls">
          <select data-app="${esc(t.id)}" data-field="status" aria-label="Status">${opts}</select>
          <label class="check" style="margin:0">Applied <input type="date" data-app="${esc(t.id)}" data-field="appliedAt" value="${esc(t.appliedAt)}"></label>
          ${url ? `<a class="button" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open posting</a>` : ""}
          ${url ? `<button data-app="${esc(t.id)}" data-app-action="tailor">Tailor my resume</button>` : ""}
          <button data-app="${esc(t.id)}" data-app-action="delete">Remove</button>
        </div>
        <details${t.notes ? " open" : ""}><summary>Notes</summary>
          <textarea rows="2" data-app="${esc(t.id)}" data-field="notes" placeholder="Contacts, interview dates, follow-ups...">${esc(t.notes)}</textarea>
        </details>
      </div>`;
    })
    .join("");
}

function editTracker(id, fn) {
  store.update((s) => {
    const t = s.tracker.find((x) => x.id === id);
    if (t) {
      fn(t);
      t.updatedAt = new Date().toISOString();
    }
  });
}

$("#tracker-list").addEventListener("change", (e) => {
  const { app, field } = e.target.dataset;
  if (!app || !field) return;
  const v = e.target.value;
  if (field === "status") {
    editTracker(app, (t) => {
      t.status = v;
      if (statusRank(v) >= statusRank("applied") && v !== "closed" && !t.appliedAt) t.appliedAt = today();
    });
    renderTracker();
  }
  if (field === "appliedAt") editTracker(app, (t) => (t.appliedAt = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ""));
  if (field === "notes") editTracker(app, (t) => (t.notes = v.slice(0, 5000)));
});

let deleteArmed = null;
$("#tracker-list").addEventListener("click", (e) => {
  const { app, appAction } = e.target.dataset;
  if (!app || !appAction) return;
  const t = store.get().tracker.find((x) => x.id === app);
  if (!t) return;
  if (appAction === "delete") {
    if (deleteArmed !== app) {
      deleteArmed = app;
      e.target.textContent = "Click again to remove";
      setTimeout(() => {
        if (deleteArmed === app) deleteArmed = null;
        e.target.textContent = "Remove";
      }, 4000);
      return;
    }
    store.update((s) => (s.tracker = s.tracker.filter((x) => x.id !== app)));
    deleteArmed = null;
    renderTracker();
  }
  if (appAction === "tailor") {
    current = null;
    $("#job-url").value = safeUrl(t.url);
    $("#job-text").value = "";
    $("#job-notes").value = t.resume ? `Start from my "${t.resume}" resume.` : "";
    setStatus("");
    setImportNote(`Loaded ${t.role} at ${t.company} from your tracker. Click "Tailor my resume" to continue.`);
    if (statusRank(t.status) < statusRank("applying")) editTracker(app, (x) => (x.status = "applying"));
    show("tailor");
  }
});

$("#btn-ta-add").addEventListener("click", () => {
  const f = {
    company: $("#ta-company").value.trim(),
    role: $("#ta-role").value.trim(),
    location: $("#ta-location").value.trim(),
    pay: $("#ta-pay").value.trim(),
    url: safeUrl($("#ta-url").value.trim()),
    resume: $("#ta-resume").value.trim(),
    why: $("#ta-why").value.trim(),
  };
  if (!f.company && !f.role) return setTrackerStatus("Add at least a company or a role.", true);
  upsertTracker(f, $("#ta-status").value);
  for (const id of ["ta-company", "ta-role", "ta-location", "ta-pay", "ta-url", "ta-resume", "ta-why"]) $("#" + id).value = "";
  setTrackerStatus(`Added ${f.role || "the job"} at ${f.company || "that company"}.`);
  renderTracker();
});

// ---- CSV in and out ----

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim()));
}

const HEADER_MAP = {
  company: "company", employer: "company",
  role: "role", title: "role", "job title": "role", position: "role",
  location: "location", pay: "pay", salary: "pay",
  "resume to send": "resume", resume: "resume",
  status: "status",
  "why it fits": "why", why: "why",
  posting: "url", url: "url", link: "url", "job link": "url",
  applied: "appliedAt", "applied on": "appliedAt", "date applied": "appliedAt", "applied date": "appliedAt",
  notes: "notes",
};
const STATUS_FROM_TEXT = (v) => {
  const t = (v || "").toLowerCase().trim();
  if (/offer/.test(t)) return "offer";
  if (/interview|screen/.test(t)) return "interview";
  if (/closed|reject|declin|withdr/.test(t)) return "closed";
  if (/applying|in progress/.test(t)) return "applying";
  if (/applied|submitted/.test(t)) return "applied";
  return "review";
};
const unguard = (v) => (/^'[=+\-@]/.test(v) ? v.slice(1) : v);
const urlFrom = (v) => (v.match(/https?:\/\/[^\s)"]+/) || [""])[0];
const dateFrom = (v) => {
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const d = new Date(v);
  return v && !isNaN(d) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "";
};

$("#tracker-import").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error("That file is too large.");
    const rows = parseCsv(await file.text());
    if (rows.length < 2) throw new Error("The file has no rows.");
    const cols = rows[0].map((h) => HEADER_MAP[h.trim().toLowerCase()] || null);
    if (!cols.includes("company") && !cols.includes("role")) throw new Error("Couldn't find a Company or Role column.");
    let added = 0, updated = 0;
    for (const r of rows.slice(1, 2001)) {
      const f = {};
      cols.forEach((c, i) => c && (f[c] = unguard((r[i] || "").trim())));
      if (!f.company && !f.role) continue;
      f.url = urlFrom(f.url || "");
      const status = STATUS_FROM_TEXT(f.status);
      const key = jobKey({ url: f.url, company: f.company, title: f.role });
      const existed = store.get().tracker.some((t) => t.key === key);
      upsertTracker({ company: f.company, role: f.role, location: f.location, pay: f.pay, resume: f.resume, why: f.why, url: f.url }, status);
      editTracker(store.get().tracker.find((t) => t.key === key).id, (t) => {
        if (f.appliedAt) t.appliedAt = dateFrom(f.appliedAt) || t.appliedAt;
        if (f.notes && !t.notes) t.notes = f.notes.slice(0, 5000);
      });
      existed ? updated++ : added++;
    }
    setTrackerStatus(`Imported ${added} new job${added === 1 ? "" : "s"}${updated ? `, and updated ${updated} already in your tracker` : ""}.`);
    renderTracker();
  } catch (err) {
    setTrackerStatus(`Couldn't import that file: ${err.message}`, true);
  }
});

$("#btn-tracker-csv").addEventListener("click", () => {
  const cols = [["Company", "company"], ["Role", "role"], ["Location", "location"], ["Pay", "pay"], ["Resume to send", "resume"], ["Status", "status"], ["Why it fits", "why"], ["Posting", "url"], ["Applied", "appliedAt"], ["Notes", "notes"]];
  const cell = (v) => {
    let t = String(v ?? "");
    if (/^[=+\-@]/.test(t)) t = "'" + t;
    return `"${t.replace(/"/g, '""')}"`;
  };
  const rows = [
    cols.map(([h]) => cell(h)).join(","),
    ...store.get().tracker.map((t) => cols.map(([, k]) => cell(k === "status" ? statusLabel(t.status) : t[k])).join(",")),
  ];
  const blob = new Blob([rows.join("\n")], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: `hyr-tracker-${today()}.csv`,
  });
  a.click();
  URL.revokeObjectURL(a.href);
});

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
  hydrateTrackerForm();
  renderJobs();
  renderTracker();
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
