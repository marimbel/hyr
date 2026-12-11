// Google sign-in with Firebase Auth, and a small profile document in Firestore.
//
// What goes to Firebase: your name and email from Google, your GitHub username
// (if you link it), and the list of skills you picked. Resumes, history, notes
// and your Anthropic API key are NOT uploaded; they stay in this browser.
// The GitHub access token from linking is kept in memory only, never saved.
import { firebaseConfig } from "./firebase-config.js";

let fb = null; // the Firebase SDK, loaded only when configured
let auth = null;
let db = null;
let currentUser = null;
let currentProfile = null;
const listeners = new Set();

export const isConfigured = () =>
  !!(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId);

export const user = () => currentUser;
export const profile = () => currentProfile;

export async function init() {
  if (!isConfigured() || fb) return;
  fb = await import("../vendor/firebase.js");
  const app = fb.initializeApp(firebaseConfig);
  auth = fb.getAuth(app);
  db = fb.getFirestore(app);
  fb.onAuthStateChanged(auth, async (u) => {
    currentUser = u;
    currentProfile = null;
    if (u) {
      try {
        currentProfile = await recordLogin(u);
      } catch (err) {
        console.warn("Couldn't save your sign-in to Firestore:", err?.code || err);
      }
    }
    listeners.forEach((cb) => cb(currentUser, currentProfile));
  });
}

export function onChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const userDoc = (uid) => fb.doc(db, "users", uid);

function cleanProfile(data) {
  const d = data || {};
  return {
    displayName: typeof d.displayName === "string" ? d.displayName.slice(0, 200) : "",
    email: typeof d.email === "string" ? d.email.slice(0, 320) : "",
    githubUser: typeof d.githubUser === "string" ? d.githubUser.replace(/[^a-z0-9-]/gi, "").slice(0, 39) : "",
    skills: typeof d.skills === "string" ? d.skills.split("\n").map((s) => s.trim().slice(0, 80)).filter(Boolean).slice(0, 200) : [],
    createdAt: d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : null,
    lastLoginAt: d.lastLoginAt?.toDate ? d.lastLoginAt.toDate().toISOString() : null,
  };
}

// Creates users/{uid} on first sign-in, then updates the login time.
async function recordLogin(u) {
  const ref = userDoc(u.uid);
  const snap = await fb.getDoc(ref);
  const basics = {
    displayName: (u.displayName || "").slice(0, 200),
    email: (u.email || "").slice(0, 320),
    lastLoginAt: fb.serverTimestamp(),
  };
  if (!snap.exists()) {
    await fb.setDoc(ref, { ...basics, githubUser: "", skills: "", createdAt: fb.serverTimestamp(), updatedAt: fb.serverTimestamp() });
  } else {
    await fb.setDoc(ref, basics, { merge: true });
  }
  return cleanProfile((await fb.getDoc(ref)).data());
}

function explain(err) {
  const code = err?.code || "";
  const messages = {
    "auth/popup-blocked": "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.",
    "auth/popup-closed-by-user": "The sign-in window was closed before finishing.",
    "auth/cancelled-popup-request": "Another sign-in window is already open.",
    "auth/unauthorized-domain": "This site's address isn't on the Firebase project's list of authorized domains. Add it in Firebase console → Authentication → Settings → Authorized domains.",
    "auth/operation-not-allowed": "This sign-in method isn't turned on in the Firebase project (Authentication → Sign-in method).",
    "auth/credential-already-in-use": "That GitHub account is already linked to a different HYR account.",
    "auth/account-exists-with-different-credential": "That GitHub account's email already belongs to another sign-in. Sign in with Google first, then link GitHub.",
    "auth/network-request-failed": "Couldn't reach Google. Check your connection.",
    "permission-denied": "Firestore refused the save. Check that firestore.rules from HYR is published in the Firebase console.",
  };
  return new Error(messages[code] || err?.message || String(err));
}

export async function signInWithGoogle() {
  if (!isConfigured()) throw new Error("Google sign-in isn't set up for this site yet. See README.md → Google sign-in.");
  await init();
  try {
    const provider = new fb.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await fb.signInWithPopup(auth, provider);
  } catch (err) {
    throw explain(err);
  }
}

export async function signOutUser() {
  if (auth) await fb.signOut(auth);
}

/**
 * Links the signed-in account to GitHub and returns the verified GitHub
 * username plus a short-lived access token (public read access only, used to
 * raise GitHub's rate limit from 60 to 5,000 requests an hour while loading).
 */
export async function linkGitHub() {
  if (!currentUser) throw new Error("Sign in with Google first, then link GitHub.");
  const provider = new fb.GithubAuthProvider(); // default scopes: public data only
  let result;
  try {
    const already = currentUser.providerData.some((p) => p.providerId === "github.com");
    result = already ? await fb.reauthenticateWithPopup(currentUser, provider) : await fb.linkWithPopup(currentUser, provider);
  } catch (err) {
    throw explain(err);
  }
  const username = fb.getAdditionalUserInfo(result)?.username || "";
  const token = fb.GithubAuthProvider.credentialFromResult(result)?.accessToken || "";
  if (!/^[a-z0-9-]{1,39}$/i.test(username)) throw new Error("GitHub didn't return a username.");
  await saveProfile({ githubUser: username });
  return { username, token };
}

export async function unlinkGitHub() {
  if (!currentUser) return;
  if (currentUser.providerData.some((p) => p.providerId === "github.com")) {
    try {
      await fb.unlink(currentUser, "github.com");
    } catch (err) {
      throw explain(err);
    }
  }
  await saveProfile({ githubUser: "" });
}

export const githubLinked = () => !!currentUser?.providerData.some((p) => p.providerId === "github.com");

/** Saves the GitHub username and/or skill list to users/{uid}. */
export async function saveProfile(partial) {
  if (!currentUser) return;
  const patch = {};
  if ("githubUser" in partial) patch.githubUser = String(partial.githubUser || "").replace(/[^a-z0-9-]/gi, "").slice(0, 39);
  if ("skills" in partial) {
    // Stored as one newline-separated string, capped at 8,000 characters (the rules enforce it too).
    let joined = "";
    for (const sk of partial.skills || []) {
      const clean = String(sk).replace(/\s+/g, " ").trim().slice(0, 80);
      if (clean && joined.length + clean.length + 1 <= 8000) joined += (joined ? "\n" : "") + clean;
    }
    patch.skills = joined;
  }
  patch.updatedAt = fb.serverTimestamp();
  try {
    await fb.setDoc(userDoc(currentUser.uid), patch, { merge: true });
  } catch (err) {
    throw explain(err);
  }
  const cleaned = cleanProfile(patch);
  currentProfile = { ...(currentProfile || cleanProfile({})) };
  if ("githubUser" in patch) currentProfile.githubUser = cleaned.githubUser;
  if ("skills" in patch) currentProfile.skills = cleaned.skills;
}

/** Deletes users/{uid}, then the sign-in account itself (or signs out if Google wants a fresh login first). */
export async function deleteCloudData() {
  if (!currentUser) return;
  try {
    await fb.deleteDoc(userDoc(currentUser.uid));
  } catch (err) {
    throw explain(err);
  }
  try {
    await fb.deleteUser(currentUser);
  } catch {
    await signOutUser();
  }
}
