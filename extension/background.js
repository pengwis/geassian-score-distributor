import {
  DEFAULTS, newLib, migrate, curveOf, orderOf, reconcile, changes, giveScore, setJokes, setJoke, split, skipGroup, undoSplit, releaseSettled, finalScores,
  ensureRound, settleRound, placeInMiddle, startPlacing, addByRaw, targets, validLib,
} from "./core.js";

const AUTH = "https://myanimelist.net/v1/oauth2";
const API = "https://api.myanimelist.net/v2";
const PAUSE = 350; // ms between score writes, to stay polite

let S; // { settings, auth, user, job, error }
let lib;
let busy = false;

const ready = (async () => {
  S = Object.assign({ settings: { ...DEFAULTS }, auth: null, user: null, job: null, error: null },
    (await chrome.storage.local.get("state")).state);
  if (S.version !== 2) { // the curve changed shape in version 2
    S.settings = { ...DEFAULTS, auto: S.settings.auto };
    S.job = null;
    S.version = 2;
  }
  await loadLib();
})();

async function loadLib() {
  const key = `lib:${S.user}`;
  lib = Object.assign(newLib(), S.user ? migrate((await chrome.storage.local.get(key))[key]) : null);
}

async function save() {
  if (lib.applied) ensureRound(lib, lib.applied);
  const data = { state: S };
  if (S.user) data[`lib:${S.user}`] = lib;
  await chrome.storage.local.set(data);
  const attention = S.error || lib.needsReview || (S.user && !S.auth);
  const waiting = lib.unrated.length + lib.placing.length;
  chrome.action.setBadgeBackgroundColor({ color: attention ? "#b3401f" : "#5b3aa6" });
  chrome.action.setBadgeText({ text: S.job ? "…" : attention ? "!" : waiting ? String(waiting) : "" });
}

const notify = (title, message) =>
  chrome.notifications.create({ type: "basic", iconUrl: "icons/128.png", title, message });

// Touching an extension API stops Chrome suspending the worker mid-wait.
async function sleep(ms) {
  for (let left = ms; left > 0; left -= 10000) {
    await new Promise((r) => setTimeout(r, Math.min(left, 10000)));
    await chrome.storage.local.get("ping");
  }
}

// ---------- sign-in ----------

async function token(params) {
  const res = await fetch(`${AUTH}/token`, {
    method: "POST",
    body: new URLSearchParams({ client_id: S.auth?.clientId ?? params.client_id, ...params }),
  });
  if (!res.ok) {
    const err = new Error(`MyAnimeList refused the sign-in (${res.status}). Check the Client ID and that the App Type is "other".`);
    err.status = res.status;
    throw err;
  }
  const t = await res.json();
  return { access: t.access_token, refresh: t.refresh_token, life: t.expires_in * 1000, expires: Date.now() + t.expires_in * 1000 };
}

async function connect(clientId) {
  const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(48)))).replace(/\+/g, "-").replace(/\//g, "_");
  const verifier = random();
  const state = random();
  const redirect_uri = chrome.identity.getRedirectURL();
  const url = `${AUTH}/authorize?` + new URLSearchParams({
    response_type: "code", client_id: clientId, state, redirect_uri, code_challenge: verifier, code_challenge_method: "plain",
  });
  const back = new URL(await chrome.identity.launchWebAuthFlow({ url, interactive: true })).searchParams;
  if (back.get("state") !== state || !back.get("code")) throw new Error("MyAnimeList didn't approve the sign-in. Try connecting again.");
  const t = await token({ client_id: clientId, grant_type: "authorization_code", code: back.get("code"), code_verifier: verifier, redirect_uri });
  S.auth = { clientId, ...t };
  S.clientId = clientId;
  S.user = (await api("/users/@me")).name;
  S.error = null;
  await loadLib(); // each account keeps its own library
  await save();
  schedule();
}

async function refresh() {
  try {
    S.auth = { ...S.auth, ...(await token({ grant_type: "refresh_token", refresh_token: S.auth.refresh })) };
    await save();
  } catch (e) {
    if (e.status >= 400 && e.status < 500 && e.status !== 429) {
      S.auth = null;
      S.job = null;
      await save();
      notify("Reconnect to MyAnimeList", "Your sign-in expired, so automatic updates are paused.");
      throw new Error("Your MyAnimeList sign-in expired. Connect again to carry on.");
    }
    throw e;
  }
}

async function api(path, init = {}) {
  if (!S.auth) throw new Error("Not connected to MyAnimeList.");
  if (S.auth.expires - Date.now() < Math.min(7 * 864e5, S.auth.life / 4)) await refresh();
  for (let attempt = 0, renewed = false; ; attempt++) {
    let res;
    try {
      res = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${S.auth.access}` } });
    } catch {
      res = { ok: false, status: 0 };
    }
    if (res.ok) return res.json();
    if (res.status === 401 && !renewed) { renewed = true; await refresh(); continue; }
    const temporary = res.status === 0 || res.status === 403 || res.status === 429 || res.status >= 500;
    if (temporary && attempt < 3) { await sleep([4000, 12000, 25000][attempt]); continue; }
    const err = new Error(res.status === 0 ? "Couldn't reach MyAnimeList. Check your connection."
      : `MyAnimeList returned an error (${res.status}). Try again in a few minutes.`);
    err.status = res.status;
    throw err;
  }
}

// ---------- list ----------

async function fetchList() {
  const items = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await api(`/users/@me/animelist?fields=list_status,mean&limit=1000&nsfw=true&offset=${offset}`);
    for (const { node, list_status: s } of page.data) {
      items.push({ id: node.id, title: node.title, mean: node.mean ?? null, pic: node.main_picture?.medium ?? null, score: s?.score ?? 0, status: s?.status });
    }
    if (!page.paging?.next) return items;
  }
}

async function write(id, score) {
  const e = lib.entries[id];
  e.pending = score;
  await save();
  await api(`/anime/${id}/my_list_status`, { method: "PATCH", body: new URLSearchParams({ score }) });
  e.mal = score;
  e.pending = null;
  await save();
}

const curveFor = (job) => (job.mode === "restore" ? null : lib.applied);

// Works from "what still differs", so it can stop and resume at any point.
async function runJob() {
  chrome.alarms.create("resume", { periodInMinutes: 1 });
  const job = S.job;
  let error = null;
  try {
    while (S.job === job) {
      const todo = changes(lib, curveFor(job)).filter((c) => !job.skipped.includes(c.id));
      if (!todo.length) break;
      job.total = job.done + todo.length;
      job.now = lib.entries[todo[0].id].title;
      try {
        await write(todo[0].id, todo[0].to);
        job.done++;
      } catch (e) {
        if (e.status !== 404) throw e;
        job.skipped.push(todo[0].id);
      }
      await sleep(PAUSE);
    }
    if (S.job === job) lib.needsReview = false;
  } catch (e) {
    error = e.message;
    throw e;
  } finally {
    const { mode, done, total, started, byUser } = job;
    S.lastJob = { mode, done, total, started, error, skipped: job.skipped.length, stopped: !error && S.job !== job };
    S.job = null;
    chrome.alarms.clear("resume");
    await save();
    if (byUser && !S.lastJob.stopped) {
      notify(error ? "Your list wasn't fully updated" : "Finished updating your list",
        error ? `${done} of ${total} scores changed. ${error}` : `${done} score${done === 1 ? "" : "s"} changed on MyAnimeList.`);
    }
  }
}

function startJob(mode, byUser = false) {
  S.job = { mode, byUser, done: 0, total: 0, skipped: [], started: Date.now(), now: "" };
  S.job.total = changes(lib, curveFor(S.job)).length;
}

const autoCap = () => Math.max(20, Math.ceil(orderOf(lib).length * 0.1));

async function autoApply() {
  if (!S.settings.auto || !lib.applied || lib.placing.length) return; // wait until new shows have a place
  const n = changes(lib, lib.applied).length;
  if (!n) { lib.needsReview = false; return; }
  if (n > autoCap()) {
    if (!lib.needsReview) notify("Check before updating", `${n} scores would change at once. Open Geassian Score Distributor to review them.`);
    lib.needsReview = true;
    return;
  }
  startJob("apply");
  await runJob();
}

async function sync() {
  const items = await fetchList();
  const known = Object.keys(lib.entries).length;
  if (known > 20 && items.length < known / 2) {
    throw new Error("MyAnimeList sent back less than half of your list, so nothing was changed. Try syncing again later.");
  }
  const r = reconcile(lib, items, S.settings.jokes);
  lib.lastSync = Date.now();
  await save();
  if (r.newlyUnrated.length) {
    const t = r.newlyUnrated;
    if (t.length === 1) notify(`You finished ${t[0]}`, "Open Geassian Score Distributor to rate it and find its place.");
    else notify(`You finished ${t.length} shows`, "Open Geassian Score Distributor to rate them and find their places.");
  }
  if (r.toPlace.length) {
    notify(r.toPlace.length === 1 ? `Where does ${r.toPlace[0]} belong?` : `${r.toPlace.length} shows need a place`,
      `Open Geassian Score Distributor to compare ${r.toPlace.length === 1 ? "it" : "each one"} with five others. Your list updates after that.`);
  }
  await autoApply();
}

/** One list operation at a time; errors are kept so the pages can show them. */
async function exclusive(fn) {
  if (busy) throw new Error("Still working on the last update. Give it a moment.");
  busy = true;
  S.error = null;
  try {
    return await fn();
  } catch (e) {
    S.error = e.message;
    throw e;
  } finally {
    busy = false;
    await save();
  }
}

// ---------- messages from the popup and dashboard ----------

/** After a show finds its place, bring MAL into line. */
async function placed(id) {
  await save();
  await autoApply();
  const e = lib.entries[id];
  if (e.mal === 0) await write(id, e.joke ? 10 : lib.applied ? finalScores(lib, lib.applied)[id] : e.raw);
}

const isScore = (x) => Number.isInteger(x) && x >= 1 && x <= 10;

const handlers = {
  state: () => null,
  connect: async ({ clientId }) => { await exclusive(() => connect(clientId)); await exclusive(sync); },
  disconnect: async () => { S.auth = null; S.job = null; await save(); },
  sync: () => exclusive(sync),
  settings: async ({ settings }) => {
    const had = S.settings.jokes;
    Object.assign(S.settings, settings);
    if (had && !S.settings.jokes) for (const id of Object.keys(lib.entries)) setJoke(lib, Number(id), false);
    if (!had && S.settings.jokes) lib.jokesDone = false;
    await save();
  },
  apply: async () => {
    if (busy) throw new Error("Still working on the last update. Give it a moment.");
    lib.applied = curveOf(S.settings);
    releaseSettled(lib, lib.applied);
    startJob("apply", true);
    exclusive(runJob).catch(() => {});
  },
  restore: async () => {
    if (busy) throw new Error("Still working on the last update. Give it a moment.");
    lib.applied = null;
    for (const { id } of [...lib.placing]) addByRaw(lib, id);
    startJob("restore", true);
    exclusive(runJob).catch(() => {});
  },
  stop: async () => { S.job = null; await save(); },
  jokes: async ({ ids }) => { setJokes(lib, ids); await save(); },
  joke: async ({ id, on }) => { setJoke(lib, id, on); await save(); },
  split: async ({ ids, dir, hold }) => { split(lib, ids, dir, curveOf(S.settings), hold); await save(); },
  skip: async ({ id }) => { skipGroup(lib, id); await save(); },
  undo: async () => { undoSplit(lib); await save(); },
  compare: async ({ id }) => {
    const t = targets(orderOf(lib), lib.applied ?? curveOf(S.settings));
    if (lib.applied && t[id]) startPlacing(lib, id, t[id]);
    await save();
  },
  round: ({ ranking }) => exclusive(async () => {
    const id = lib.placing[0]?.id;
    if (settleRound(lib, ranking, lib.applied)) await placed(id);
  }),
  skipRound: () => exclusive(async () => {
    const id = lib.placing[0]?.id;
    if (!id) return;
    placeInMiddle(lib, lib.applied);
    await placed(id);
  }),
  dismiss: async ({ id }) => {
    lib.dismissed[id] = 1;
    lib.unrated = lib.unrated.filter((u) => u.id !== id);
    await save();
  },
  rate: ({ id, raw }) => exclusive(async () => {
    const u = lib.unrated.find((x) => x.id === id);
    if (!u || !isScore(raw)) return;
    lib.entries[id] = { title: u.title, mean: u.mean, pic: u.pic, raw, mal: 0, pending: null, joke: false };
    giveScore(lib, id, raw, S.settings.jokes);
    lib.unrated = lib.unrated.filter((x) => x.id !== id);
    await save();
    if (!lib.placing.some((p) => p.id === id)) await placed(id);
  }),
  import: async ({ backup }) => {
    if (busy) throw new Error("Still working on the last update. Give it a moment.");
    if (backup?.user !== S.user) throw new Error("That backup belongs to a different MyAnimeList account.");
    let loaded = null;
    try { loaded = migrate(backup.lib); } catch { /* reported below */ }
    if (!validLib(loaded)) throw new Error("That file isn't a Geassian Score Distributor backup.");
    lib = Object.assign(newLib(), loaded, { adopt: true });
    await save();
    await exclusive(sync);
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    await ready;
    let error = null;
    try {
      await handlers[msg.type](msg);
    } catch (e) {
      error = e.message;
    }
    const { auth, ...rest } = S;
    reply({ ...rest, connected: !!auth, busy, lib, failed: error });
  })();
  return true;
});

// ---------- when to check the list ----------

function schedule() {
  chrome.alarms.create("poll", { delayInMinutes: 30, periodInMinutes: 30 });
}
chrome.runtime.onInstalled.addListener(({ reason }) => {
  schedule();
  if (reason === "install") chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => {
  schedule();
  chrome.alarms.create("soon", { delayInMinutes: 0.5 });
});

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  await ready;
  if (!S.auth || busy) return;
  // A saved job with nothing running means Chrome suspended us part-way.
  if (S.job) return exclusive(runJob).catch(() => {});
  if (name !== "resume") return exclusive(sync).catch(() => {});
});

// Saving an entry on the MAL site triggers a check about 30 seconds later.
chrome.webRequest.onCompleted.addListener((d) => {
  if (d.method === "POST" && d.statusCode < 400) chrome.alarms.create("soon", { delayInMinutes: 0.5 });
}, { urls: ["https://myanimelist.net/ownlist/anime/*"] });

chrome.notifications.onClicked.addListener(() => chrome.runtime.openOptionsPage());
