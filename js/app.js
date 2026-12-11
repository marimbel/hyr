import * as store from "./store.js";
import { loadRepos } from "./github.js";
import { fetchJobPosting, tailorResume } from "./claude.js";
import { sanitizeHtml } from "./sanitize.js";
import { learnMoreUrl, courseSearchUrl, detectSkills } from "./skills.js";
import * as account from "./account.js";
import * as tracker from "./tracker.js";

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
  if (view === "tracker") tracker.renderTracker();
  if (view === "leads") tracker.renderLeads();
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
    (repos ? `, ${repos} GitHub repo${repos === 1 ? "" : "s"}` : "") +
    (s.skills.length ? `, ${s.skills.length} confirmed skill${s.skills.length === 1 ? "" : "s"}` : "") +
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

let githubToken = ""; // from linking GitHub; memory only, never saved

const mySkillSet = () => new Set(store.get().skills.map((sk) => sk.name.toLowerCase()));
const learnLink = (skill, label = "Learn more") =>
  `<a href="${esc(learnMoreUrl(skill))}" target="_blank" rel="noopener noreferrer" title="Learn more about ${esc(skill)}">${esc(label)}</a>`;

// Repos saved before skills existed get theirs worked out on the fly.
const repoSkills = (r) => (r.skills?.length ? r.skills : detectSkills(r));

function renderRepos() {
  const { repos } = store.get().github;
  const mine = mySkillSet();
  $("#repo-list").innerHTML = repos
    .map((r, i) => {
      const skills = repoSkills(r);
      const chips = skills
        .map(
          (sk) =>
            `<button class="chip-toggle ${mine.has(sk.toLowerCase()) ? "on" : ""}" data-repo-skill="${esc(sk)}" data-repo-idx="${i}" title="${mine.has(sk.toLowerCase()) ? "In My skills. Click to remove." : "Click to add to My skills"}">${mine.has(sk.toLowerCase()) ? "✓ " : "+ "}${esc(sk)}</button>`
        )
        .join("");
      return `<li>
        <label class="check grow"><input type="checkbox" data-toggle-repo="${esc(r.name)}" ${r.enabled ? "checked" : ""}>
          <span class="grow"><a href="${/^https:\/\/github\.com\//.test(r.url) ? esc(r.url) : "#"}" target="_blank" rel="noopener noreferrer">${esc(r.name)}</a>
          <span class="meta">${esc(r.language || "")}${r.description ? " · " + esc(r.description) : ""}${r.readme ? " · has README" : " · no README"}</span></span></label>
        <div class="repo-skills">${
          skills.length
            ? `<span class="meta">Skills:</span> ${chips} <button class="link" data-repo-all="${i}">Add all</button>`
            : `<span class="meta">No skills detected. Add a README or topics to this repo, or add skills by hand below.</span>`
        }</div>
      </li>`;
    })
    .join("");
}

function addSkills(names, repoName) {
  store.update((s) => {
    for (const name of names) {
      const clean = String(name).trim().slice(0, 80);
      if (!clean) continue;
      let sk = s.skills.find((x) => x.name.toLowerCase() === clean.toLowerCase());
      if (!sk) s.skills.push((sk = { name: clean, from: [] }));
      if (repoName && !sk.from.includes(repoName)) sk.from.push(repoName);
    }
  });
  skillsChanged();
}

function removeSkill(name) {
  store.update((s) => (s.skills = s.skills.filter((x) => x.name.toLowerCase() !== String(name).toLowerCase())));
  skillsChanged();
}

$("#repo-list").addEventListener("change", (e) => {
  const name = e.target.dataset.toggleRepo;
  if (name) store.update((s) => (s.github.repos.find((r) => r.name === name).enabled = e.target.checked));
});

$("#repo-list").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-repo-skill]");
  const all = e.target.closest("[data-repo-all]");
  if (chip) {
    const repo = store.get().github.repos[Number(chip.dataset.repoIdx)];
    const sk = chip.dataset.repoSkill;
    if (mySkillSet().has(sk.toLowerCase())) removeSkill(sk);
    else addSkills([sk], repo?.name);
  }
  if (all) {
    const repo = store.get().github.repos[Number(all.dataset.repoAll)];
    if (repo) addSkills(repoSkills(repo), repo.name);
  }
});

async function loadGitHub(user) {
  const btn = $("#btn-gh");
  btn.disabled = true;
  btn.textContent = "Loading...";
  try {
    const includeForks = $("#gh-forks").checked;
    const repos = await loadRepos(user, { includeForks, token: githubToken });
    store.update((s) => (s.github = { user, includeForks, repos, loadedAt: new Date().toISOString() }));
    $("#gh-user").value = user;
    renderRepos();
    refreshSetupWarning();
  } catch (err) {
    $("#repo-list").innerHTML = `<li class="meta" style="color:var(--danger)">${esc(err.message)}</li>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Load repos";
  }
}

$("#btn-gh").addEventListener("click", async () => {
  const user = $("#gh-user").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/.*$/, "").replace(/[^a-z0-9-]/gi, "");
  if (!user) return;
  await loadGitHub(user);
  if (account.user()) account.saveProfile({ githubUser: user }).catch(() => {});
});

$("#btn-gh-link").addEventListener("click", async () => {
  const status = $("#gh-link-status");
  if (!account.user()) {
    try {
      status.textContent = "Sign in with Google first...";
      await account.signInWithGoogle();
    } catch (err) {
      status.textContent = err.message;
      return;
    }
  }
  try {
    status.textContent = "Waiting for GitHub...";
    const { username, token } = await account.linkGitHub();
    githubToken = token;
    status.textContent = `Linked as ${username}. Loading your repos...`;
    await loadGitHub(username);
    status.textContent = `Linked as ${username}.`;
    renderAccount();
  } catch (err) {
    status.textContent = err.message;
  }
});

// ---------------- profile: my skills ----------------

function renderSkills() {
  const { skills } = store.get();
  $("#my-skills").innerHTML = skills.length
    ? skills
        .map(
          (sk) => `<span class="chip mine" title="${sk.from.length ? "From: " + esc(sk.from.join(", ")) : "Added by hand"}">${esc(sk.name)}
            ${learnLink(sk.name)}
            <button data-del-skill="${esc(sk.name)}" aria-label="Remove ${esc(sk.name)}">×</button></span>`
        )
        .join("")
    : `<span class="meta">No skills yet. Pick them from your GitHub projects above, or type one below.</span>`;
}

$("#my-skills").addEventListener("click", (e) => {
  const del = e.target.closest("[data-del-skill]");
  if (del) removeSkill(del.dataset.delSkill);
});

function addTypedSkill() {
  const v = $("#skill-input").value.trim();
  if (!v) return;
  addSkills(v.split(/\s*,\s*/));
  $("#skill-input").value = "";
}
$("#btn-add-skill").addEventListener("click", addTypedSkill);
$("#skill-input").addEventListener("keydown", (e) => e.key === "Enter" && addTypedSkill());

let skillSyncTimer = null;
function skillsChanged() {
  renderSkills();
  renderRepos();
  refreshSetupWarning();
  if (!account.user()) return;
  clearTimeout(skillSyncTimer);
  skillSyncTimer = setTimeout(() => {
    account.saveProfile({ skills: store.get().skills.map((sk) => sk.name) }).catch((err) => console.warn(err.message));
  }, 800);
}

// ---------------- account (Google sign-in + Firebase) ----------------

function renderAccount() {
  const u = account.user();
  const p = account.profile();
  $("#btn-signin").classList.toggle("hidden", !!u);
  $("#account-chip").classList.toggle("hidden", !u);
  $("#btn-signout").classList.toggle("hidden", !u);
  $("#btn-delete-cloud").classList.toggle("hidden", !u);
  if (u) {
    $("#account-chip").textContent = u.displayName || u.email || "Signed in";
    $("#account-chip").title = u.email || "";
    $("#account-details").innerHTML = `<p>Signed in as <b>${esc(u.displayName || "")}</b> ${esc(u.email ? `(${u.email})` : "")}</p>
      <p class="hint">GitHub: ${account.githubLinked() ? `linked${p?.githubUser ? ` as ${esc(p.githubUser)}` : ""}` : "not linked"}${p?.createdAt ? ` · member since ${esc(new Date(p.createdAt).toLocaleDateString())}` : ""}</p>`;
  } else {
    $("#account-details").innerHTML = account.isConfigured()
      ? `<p class="hint">Not signed in. HYR works without an account; sign in to keep your skills and GitHub link across devices.</p>
         <button id="btn-signin-2" class="primary">Sign in with Google</button>`
      : `<p class="hint">Google sign-in isn't set up for this site yet. The site owner adds a Firebase config in <code>js/firebase-config.js</code> (see README → Google sign-in).</p>`;
  }
  $("#gh-link-status").textContent = account.githubLinked() && p?.githubUser ? `Linked as ${p.githubUser}.` : $("#gh-link-status").textContent;
}

async function doSignIn() {
  try {
    await account.signInWithGoogle();
  } catch (err) {
    $("#account-details").insertAdjacentHTML("beforeend", `<p class="meta" style="color:var(--danger)">${esc(err.message)}</p>`);
    show("settings");
  }
}
$("#btn-signin").addEventListener("click", doSignIn);
document.addEventListener("click", (e) => e.target.id === "btn-signin-2" && doSignIn());
$("#btn-signout").addEventListener("click", () => {
  githubToken = "";
  account.signOutUser();
});
let deleteArmed = false;
$("#btn-delete-cloud").addEventListener("click", async (e) => {
  if (!deleteArmed) {
    deleteArmed = true;
    e.target.textContent = "Click again to delete your account data";
    setTimeout(() => {
      deleteArmed = false;
      e.target.textContent = "Delete my account data";
    }, 4000);
    return;
  }
  deleteArmed = false;
  e.target.textContent = "Delete my account data";
  try {
    await account.deleteCloudData();
  } catch (err) {
    $("#account-details").insertAdjacentHTML("beforeend", `<p class="meta" style="color:var(--danger)">${esc(err.message)}</p>`);
  }
});

account.onChange((u, p) => {
  if (u && p) {
    // Bring skills and GitHub username saved on another device into this one.
    const local = mySkillSet();
    const fromCloud = p.skills.filter((sk) => !local.has(sk.toLowerCase()));
    if (fromCloud.length) store.update((s) => s.skills.push(...fromCloud.map((name) => ({ name, from: [] }))));
    if (p.githubUser && !store.get().github.user) $("#gh-user").value = p.githubUser;
    // And push this device's skills up if the cloud is missing some.
    if (store.get().skills.length > p.skills.length) skillsChanged();
    else renderSkills();
    renderRepos();
  }
  if (!u) githubToken = "";
  renderAccount();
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
      skills: s.skills,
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
    store.update((st) => {
      st.history.unshift(entry);
      // If this job is already in the tracker (say, from a lead), link the resume to it.
      const job = url && st.jobs.find((j) => j.url === url && !j.historyId);
      if (job) job.historyId = entry.id;
    });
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
          <p class="hint"><b>Stack:</b> ${p.stack.map((x) => `<a href="${esc(learnMoreUrl(x))}" target="_blank" rel="noopener noreferrer" title="Learn more about ${esc(x)}">${esc(x)}</a>`).join(", ")} · <b>Time:</b> ${esc(p.time_estimate)} (${esc(p.difficulty)})</p>
          <ol>${p.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
          <div class="bullet-preview"><b>Resume bullet once it's done:</b><br>${esc(p.resume_bullet_after_done)}</div>
        </div>`
      )
      .join("")
  );
}

// A gap plus "learn more" links: official docs for any skills we recognize in
// it, then a general search and a course search.
function renderGap(gap) {
  const known = detectSkills({ readme: gap }).slice(0, 3);
  const links = [
    ...known.map((sk) => `<a href="${esc(learnMoreUrl(sk))}" target="_blank" rel="noopener noreferrer">Learn ${esc(sk)}</a>`),
    `<a href="https://www.google.com/search?q=${esc(encodeURIComponent(`how to learn ${String(gap).slice(0, 150)}`))}" target="_blank" rel="noopener noreferrer">Search</a>`,
    `<a href="${esc(courseSearchUrl(known[0] || gap))}" target="_blank" rel="noopener noreferrer">Courses</a>`,
  ];
  return `<div class="gap-row"><span class="tag miss">${esc(gap)}</span><span class="learn">${links.join("")}</span></div>`;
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
      ${m.gaps.length ? `<p class="hint">Each gap has links to learn it. Once you've really built something with it, add it to My skills.</p>` + m.gaps.map(renderGap).join("") : '<span class="hint">None found.</span>'}
      <h3>Keywords added from the posting</h3>
      <div class="tags">${m.keywords_added.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</div>
    </div>`;
}

function openResult(entry) {
  current = entry;
  const tracked = store.get().jobs.find((j) => j.historyId === entry.id);
  $("#btn-track").textContent = tracked ? "In tracker" : "Add to tracker";
  $("#btn-track").disabled = !!tracked;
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
$("#btn-track").addEventListener("click", () => {
  if (!current) return;
  const r = current.result;
  tracker.addJob({
    company: r.job.company,
    title: r.job.title,
    url: current.jobUrl,
    status: "applied",
    historyId: current.id,
  });
  $("#btn-track").textContent = "In tracker";
  $("#btn-track").disabled = true;
});
document.addEventListener("hyr:open-history", (e) => {
  const h = store.get().history.find((x) => x.id === e.detail);
  if (h) openResult(h);
});
document.addEventListener("hyr:tailor-url", (e) => {
  $("#job-url").value = e.detail;
  $("#job-text").value = "";
  show("tailor");
});
$("#btn-back").addEventListener("click", () => {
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
  renderSkills();
  renderAccount();
  refreshSetupWarning();
  tracker.refresh();
}

hydrate();
tracker.init();
account.init().catch((err) => console.warn("Firebase didn't start:", err));
show("tailor");
