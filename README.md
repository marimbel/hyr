# HYR

Tailor your resume to any job posting with Claude, right from GitHub Pages.

- Paste a job link or the job description.
- HYR rewrites your resume for that job using only what's true in your past resumes, your GitHub repos, and your notes.
- It suggests 3 projects you could build to prove the job's main responsibilities, with build steps and a resume bullet for when you finish.
- Edit the result in the page, then download it as a one-page PDF.

## Jobs on LinkedIn and other sites that block links

LinkedIn, Indeed, Workday and similar sites block automated reading. For those, use the **Send to HYR** bookmark button (setup steps are on the Tailor page under the description box). Click it while viewing a job and HYR opens with the job text filled in. It copies only the text you can already see, and passes it to HYR in the address fragment, which never leaves your browser. You can also paste the description directly.

## Privacy

This is a static site with no server. Your resumes, your Anthropic API key, and your history are kept in your browser's local storage only. The page sends your material to the Anthropic API (to tailor) and reads public repos from the GitHub API. Nothing personal is stored in this repository.

## Setup

1. Get an Anthropic API key at https://console.anthropic.com/settings/keys and add a few dollars of credit.
2. Open the site, go to **Settings**, and paste the key.
3. In **My profile**, upload your resume PDFs (past tailored versions help too) and load your GitHub username.
4. Go to **Tailor**, paste a job, and click **Tailor my resume**.

## Hosting on GitHub Pages

Repo **Settings → Pages → Build and deployment → Deploy from a branch → `main` / root**. The site appears at `https://<username>.github.io/resumatch/`.

## How it works

| File | What it does |
|---|---|
| `index.html`, `css/style.css` | The page |
| `js/app.js` | UI, rendering, history |
| `js/claude.js` | Claude calls: reads job links with the web fetch tool, then tailors with structured JSON output (Claude Opus 5.5 by default) |
| `js/github.js` | Loads public repos and READMEs |
| `js/jobimport.js` | The Send to HYR bookmark button and reading jobs it sends |
| `js/pdf.js` | Extracts text and links from PDFs in the browser |
| `js/store.js` | Local storage |
| `vendor/` | Bundled `@anthropic-ai/sdk` 1.17.0 and `pdfjs-dist` 6.5.438 so the site needs no build step |

Model, cost: Opus 5.5 costs roughly $0.10 to $0.25 per tailored resume. Sonnet 5.5 and Haiku 5.5 are cheaper options in Settings.
