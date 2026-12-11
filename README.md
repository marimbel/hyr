# HYR

Tailor your resume to any job posting with Claude, right from GitHub Pages.

- Paste a job link or the job description.
- HYR rewrites your resume for that job using only what's true in your past resumes, your GitHub repos, and your notes.
- It suggests 3 projects you could build to prove the job's main responsibilities, with build steps and a resume bullet for when you finish.
- Edit the result in the page, then download it as a one-page PDF.
- Link your GitHub to pull in your projects and the skills they show, and pick which skills go in **My skills**.
- Every skill, job gap and project stack item has a "learn more" link (official docs where HYR knows them, plus search and course links).
- **Tracker**: every job you've saved, applied to, interviewed for, been offered or been hired for, as a board or a list, with your response rate and a nudge when an application has gone quiet for two weeks.
- **Leads**: new openings every day from the companies you follow, 25, 50, 75 or 100 a day (you choose), ranked by your target roles, locations and skills. Save one, mark it applied, or tailor your resume to it in one click.
- Optional: sign in with Google so your skills and GitHub link follow you to other devices (Firebase).

## Privacy

This is a static site with no server. Your resumes, your Anthropic API key, and your history are kept in your browser's local storage only. The page sends your material to the Anthropic API (to tailor) and reads public repos from the GitHub API. Nothing personal is stored in this repository.

If you sign in with Google, HYR also saves one small document in Firebase Firestore (`users/{your uid}`): your name, email, linked GitHub username, your skill list, and sign-in times. `firestore.rules` lets only you read or change it and rejects any other fields, so resumes, history, notes and API keys can't end up there. **Settings → Account → Delete my account data** removes it. Firebase keeps your sign-in session in this browser's IndexedDB for the site's address, next to HYR's local storage, so the same "don't use it on a shared computer" advice applies. Linking GitHub uses GitHub's default scope (public data only); the token is kept in memory for that session and never saved.

## Daily job leads

HYR has no server, so it reads job boards straight from your browser. It uses the public job-board feeds of **Greenhouse**, **Lever** and **Ashby**, which many tech and robotics companies use for their careers pages. They need no key or sign-up, and the request only names the company's board, nothing about you.

1. Go to **Leads**. Under *What to look for*, type the roles you want (comma separated, for example `test engineer, robotics, validation`) and places (`California, Remote`).
2. Under *Companies you follow*, paste a careers link for each company, for example `https://job-boards.greenhouse.io/figureai`, `https://jobs.lever.co/<company>` or `https://jobs.ashbyhq.com/<company>`. If you're not sure, open any job at that company: if its link is on one of those three sites, paste it and HYR finds the board.
3. Pick **25, 50, 75 or 100** leads per day.

The first time you open HYR each day, it checks every board, drops jobs it has already shown you, ranks the rest and keeps the top ones. **Check now** tops up today's list at any time. The daily number is a maximum: you get that many only when the companies you follow have that many new matching jobs, so follow more companies (or loosen the keywords) to reach 75 or 100. Companies on Workday or their own sites (for example NVIDIA) can't be read from a browser; add those jobs to the Tracker by hand.

**Security notes.** The page's Content-Security-Policy allows exactly three more hosts, for reading data only: `boards-api.greenhouse.io`, `api.lever.co` and `api.ashbyhq.com`. Requests send no cookies or referrer. Everything those boards return is treated as untrusted: only `https://` job links are kept, all text is escaped before it's shown, and imported backups are rebuilt field by field.

Leads and the tracker are saved in this browser only (they're in **Export my data**), not in Firebase.

## Setup

1. Get an Anthropic API key at https://console.anthropic.com/settings/keys and add a few dollars of credit.
2. Open the site, go to **Settings**, and paste the key.
3. In **My profile**, upload your resume PDFs (past tailored versions help too) and load your GitHub username.
4. Go to **Tailor**, paste a job, and click **Tailor my resume**.

## Google sign-in (Firebase)

HYR works without this. Do it once if you want the sign-in button to work.

1. **Create a project** at https://console.firebase.google.com → *Add project* (Google Analytics not needed).
2. **Add a web app**: Project settings (gear) → *General* → *Your apps* → `</>` Web. Skip Firebase Hosting. Copy the `firebaseConfig` object it shows.
3. **Paste the config** into `js/firebase-config.js`, replacing `null`:
   ```js
   export const firebaseConfig = {
     apiKey: "AIza...",
     authDomain: "your-project.firebaseapp.com",
     projectId: "your-project",
     appId: "1:...:web:...",
   };
   ```
   These values aren't secret; the security rules below are what protect the data. If your `authDomain` isn't on `firebaseapp.com` or `web.app`, add it to `frame-src` in the Content-Security-Policy line of `index.html`.
4. **Turn on Google sign-in**: *Build → Authentication → Get started → Sign-in method → Google → Enable*, pick a support email, save.
5. **Allow your site's address**: *Authentication → Settings → Authorized domains → Add domain* → `<username>.github.io` (and `localhost` is there already for testing).
6. **Create the database**: *Build → Firestore Database → Create database* → production mode → pick a region near you.
7. **Publish the rules**: *Firestore Database → Rules*, replace everything with the contents of `firestore.rules` from this repo, then *Publish*. (Or `firebase deploy --only firestore:rules` with the Firebase CLI.)
8. **Optional, for "Link GitHub account"**: on GitHub, go to *Settings → Developer settings → OAuth Apps → New OAuth App*. Homepage URL: your Pages URL. Authorization callback URL: `https://<your-project>.firebaseapp.com/__/auth/handler` (Firebase shows the exact callback URL on the GitHub provider screen). In Firebase: *Authentication → Sign-in method → Add new provider → GitHub*, paste the GitHub app's Client ID and a new Client secret, save. Without this, people can still type a GitHub username to load their repos.

9. **Lock it down**: keep *Authorized domains* to just `localhost` and `<username>.github.io` (remove any others you don't use). Then in Google Cloud console → *APIs & Services → Credentials*, open the "Browser key" Firebase created, set *Application restrictions → Websites* to `https://<username>.github.io/*` (and `http://localhost/*` if you test locally), and save. This stops other sites from using your Firebase key.

Signed-in users appear under *Authentication → Users*, and their profile documents under *Firestore Database → Data → users*.

**Security notes.** Sign-in needs a few new hosts in the page's Content-Security-Policy: `apis.google.com` (Google's sign-in helper script, loaded only when someone signs in), `*.firebaseapp.com` / `*.web.app` frames (Firebase's sign-in handler), and `identitytoolkit`, `securetoken` and `firestore.googleapis.com` for API calls. The Firebase SDK itself is bundled in `vendor/firebase.js` (Firebase JS SDK 13.5.0: app, auth and Firestore Lite), so no other outside scripts are loaded.

## Hosting on GitHub Pages

Repo **Settings → Pages → Build and deployment → Deploy from a branch → `main` / root**. The site appears at `https://<username>.github.io/resumatch/`.

## How it works

| File | What it does |
|---|---|
| `index.html`, `css/style.css` | The page |
| `js/app.js` | UI, rendering, history |
| `js/tracker.js` | The job tracker and the daily leads inbox |
| `js/leads.js` | Reads Greenhouse, Lever and Ashby job boards and ranks new jobs |
| `js/claude.js` | Claude calls: reads job links with the web fetch tool, then tailors with structured JSON output (Claude Opus 5.5 by default) |
| `js/github.js` | Loads public repos, READMEs and languages, and finds each repo's skills |
| `js/skills.js` | Skill detection and "learn more" links |
| `js/account.js`, `js/firebase-config.js` | Google sign-in (Firebase Auth) and the Firestore profile |
| `firestore.rules` | Firestore security rules: each person can only touch their own `users/{uid}` document |
| `js/pdf.js` | Extracts text and links from PDFs in the browser |
| `js/store.js` | Local storage |
| `vendor/` | Bundled `@anthropic-ai/sdk` 1.17.0, `pdfjs-dist` 6.5.438 and `firebase` 13.5.0 so the site needs no build step |

Model, cost: Opus 5.5 costs roughly $0.10 to $0.25 per tailored resume. Sonnet 5.5 and Haiku 5.5 are cheaper options in Settings.
