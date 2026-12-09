# HYR

Tailor your resume to any job posting with Claude, right from GitHub Pages.

- Paste a job link or the job description.
- HYR rewrites your resume for that job using only what's true in your past resumes, your GitHub repos, and your notes.
- It suggests 3 projects you could build to prove the job's main responsibilities, with build steps and a resume bullet for when you finish.
- Edit the result in the page, then download it as a one-page PDF.
- **Jobs:** find new postings that fit your resumes every day, scored against your background, with one click to tailor for any of them.
- **Tracker:** keep track of every job you're considering or have applied to, from To review through Offer.

## Daily job finder

Open the **Jobs** tab, set your target roles (or leave them blank and HYR picks from your resumes), locations and seniority, and click **Find jobs now**. Turn on **Search once a day** and HYR runs a new search the first time you open it each day.

Each search makes two Claude calls with your key. The first uses the web search tool to find open postings that fit your resumes, repos and notes, preferring the employer's own posting page and skipping anything you've already seen. The second scores each posting against your background (fit score, why you fit, gaps, and which of your resumes to start from). New finds land in **New**. From there you can open the posting, click **Tailor my resume** to load it into the Tailor page, or mark it **Saved**, **Applied** or **Hidden**. **Download as CSV** exports the whole list for a spreadsheet tracker.

Jobs you **Save** go into the Tracker as To review, **Tailor my resume** moves them to Applying, and **Mark applied** moves them to Applied. Later searches skip anything already in your tracker.

## Application tracker

The **Tracker** tab lists every job you're considering or have applied to, with the same columns as a spreadsheet tracker: company, role, location, pay, resume to send, status, why it fits and the posting link, plus the date you applied and your notes. Filter by status (To review, Applying, Applied, Interview, Offer, Closed / Rejected), search, change a status from its dropdown (moving a job to Applied fills in today's date), open the posting, or jump to Tailor. **Import CSV** reads a spreadsheet export with those column names (re-importing updates jobs you already have instead of adding duplicates), and **Download as CSV** exports the tracker. Add one by hand at the bottom.

Because HYR has no server, the daily search runs when you open the page, not at a set time. A search costs about the same as one or two tailored resumes. Always check that a posting is still open before applying.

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
| `js/claude.js` | Claude calls: reads job links with the web fetch tool, tailors with structured JSON output (Claude Opus 5.5 by default), and finds and scores new postings with the web search tool |
| `js/github.js` | Loads public repos and READMEs |
| `js/jobimport.js` | The Send to HYR bookmark button and reading jobs it sends |
| `js/pdf.js` | Extracts text and links from PDFs in the browser |
| `js/store.js` | Local storage |
| `vendor/` | Bundled `@anthropic-ai/sdk` 1.17.0 and `pdfjs-dist` 6.5.438 so the site needs no build step |

Model, cost: Opus 5.5 costs roughly $0.10 to $0.25 per tailored resume. Sonnet 5.5 and Haiku 5.5 are cheaper options in Settings.
