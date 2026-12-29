// Pure logic: no browser APIs, so it can be tested on its own.
//
// entries  id -> { title, mean, pic, raw, mal, pending, joke }
//   raw      the score you gave the show yourself; only you change it
//   mal      the score on MyAnimeList, as far as we know
//   pending  a score we were writing when something interrupted us
//   joke     sits at 10, outside the curve and every comparison
// groups   your ranking, best first. Each group holds shows you haven't chosen
//          between yet; inside a group the order starts as the community average.
// held     shows from splits you skipped; they keep their current MAL score
// placing  shows waiting to be compared with five others

export const DEFAULTS = { mean: 5.5, sd: 1.8, auto: true, jokes: false };

export const newLib = () => ({
  entries: {}, groups: [], placing: [], held: {}, undo: [], unrated: [], dismissed: {},
  jokesDone: false, applied: null, lastSync: 0, needsReview: false, adopt: false,
});

export const curveOf = (settings) => ({ mean: settings.mean, sd: settings.sd, top: settings.jokes ? 9 : 10 });
export const orderOf = (lib) => lib.groups.flat();

/** Version 1 kept one flat order; split it back into groups of equal scores. */
export function migrate(old) {
  if (!old || !Array.isArray(old.order)) return old;
  const { order, decided, ...rest } = old;
  const lib = { ...newLib(), ...rest, applied: null, needsReview: false };
  for (const id of order) {
    const last = lib.groups.at(-1);
    if (last && lib.entries[last[0]].raw === lib.entries[id].raw) last.push(id);
    else lib.groups.push([id]);
  }
  return lib;
}

function phi(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592)
    * t * Math.exp(-z * z / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

const edge = (k, { mean, sd }) => phi((k + 0.5 - mean) / sd);

/** Map of id -> score, by handing each rank its slice of the curve. */
export function targets(order, curve) {
  const out = {};
  const n = order.length;
  const edges = Array.from({ length: curve.top - 1 }, (_, i) => edge(i + 1, curve));
  order.forEach((id, i) => {
    const p = (n - i - 0.5) / n;
    const k = edges.findIndex((e) => p <= e);
    out[id] = k < 0 ? curve.top : k + 1;
  });
  return out;
}

/** What every show ends up with: the curve, except for jokes and skipped shows. */
export function finalScores(lib, curve) {
  const t = targets(orderOf(lib), curve);
  for (const [id, e] of Object.entries(lib.entries)) {
    if (e.joke) t[id] = 10;
    else if (lib.held[id] && e.mal && t[id]) t[id] = e.mal;
  }
  return t;
}

/** Scores that differ from what MAL has. curve = null means "put my own scores back". */
export function changes(lib, curve) {
  const t = curve ? finalScores(lib, curve) : null;
  return Object.keys(lib.entries).map(Number)
    .map((id) => {
      const e = lib.entries[id];
      return { id, from: e.mal, to: t ? t[id] : e.raw };
    })
    .filter((c) => c.to && c.from !== c.to);
}

// ---------- editing the ranking ----------

const community = (e) => e.mean ?? 7;

function remove(lib, id) {
  lib.groups = lib.groups.map((g) => g.filter((x) => x !== id)).filter((g) => g.length);
  lib.placing = lib.placing.filter((p) => p.id !== id);
  delete lib.held[id];
  lib.undo = [];
}

/** Join the shows you gave the same score, before the list has been sorted. */
export function addByRaw(lib, id) {
  remove(lib, id);
  const e = lib.entries[id];
  const same = lib.groups.filter((g) => g.some((x) => lib.entries[x].raw === e.raw));
  if (same.length) {
    const g = same[Math.floor(same.length / 2)];
    const at = g.findIndex((x) => community(lib.entries[x]) < community(e));
    g.splice(at < 0 ? g.length : at, 0, id);
  } else {
    const at = lib.groups.findIndex((g) => Math.max(...g.map((x) => lib.entries[x].raw)) < e.raw);
    lib.groups.splice(at < 0 ? lib.groups.length : at, 0, [id]);
  }
}

function insertAt(lib, id, at) {
  let start = 0;
  for (const g of lib.groups) {
    if (at <= start + g.length) { g.splice(at - start, 0, id); return; }
    start += g.length;
  }
  lib.groups.push([id]);
}

export function setJokes(lib, ids) {
  for (const id of Object.keys(lib.entries).map(Number)) {
    const e = lib.entries[id];
    if (e.raw !== 10) continue;
    setJoke(lib, id, ids.includes(id));
  }
  lib.jokesDone = true;
}

export function setJoke(lib, id, on) {
  const e = lib.entries[id];
  if (!e) return;
  if (on) { remove(lib, id); e.joke = true; } else if (e.joke) { e.joke = false; addByRaw(lib, id); }
}

// ---------- sorting: "10 of these have to move down" ----------

const isHeld = (lib, g) => g.some((id) => lib.held[id]);

/**
 * The next group the curve cuts through, or null when nothing needs choosing.
 * Looks at the groups you skipped instead when skipped is true.
 */
export function nextSplit(lib, curve, skipped = false) {
  const order = orderOf(lib);
  const t = targets(order, curve);
  let left = 0;
  let step = null;
  for (const g of lib.groups) {
    if (isHeld(lib, g) !== skipped) continue;
    const cuts = [];
    for (let i = 1; i < g.length; i++) if (t[g[i - 1]] !== t[g[i]]) cuts.push(i);
    left += cuts.length;
    if (cuts.length && !step) {
      const up = cuts[0];
      const down = g.length - cuts.at(-1);
      const dir = up <= down ? "up" : "down";
      const count = dir === "up" ? up : down;
      const rest = dir === "up" ? g.slice(up) : g.slice(0, -down);
      step = { ids: [...g], dir, count, to: t[dir === "up" ? g[0] : g.at(-1)], restScores: [...new Set(rest.map((x) => t[x]))] };
    }
  }
  return step && { ...step, left };
}

const remember = (lib) => {
  lib.undo = [...lib.undo, { groups: lib.groups.map((x) => [...x]), held: { ...lib.held } }].slice(-30);
};

/** A skipped group stops being skipped once the curve no longer cuts through it. */
export function releaseSettled(lib, curve) {
  const t = targets(orderOf(lib), curve);
  for (const g of lib.groups) if (g.every((id) => t[id] === t[g[0]])) for (const id of g) delete lib.held[id];
}

/** Move the picked shows up or down. With hold, the rest of the group is left for later. */
export function split(lib, picked, dir, curve, hold = false) {
  const i = lib.groups.findIndex((g) => g.includes(picked[0]));
  const g = lib.groups[i];
  if (!g || !picked.every((id) => g.includes(id)) || picked.length >= g.length) return;
  remember(lib);
  const chosen = g.filter((id) => picked.includes(id));
  const rest = g.filter((id) => !picked.includes(id));
  lib.groups.splice(i, 1, ...(dir === "up" ? [chosen, rest] : [rest, chosen]));
  for (const id of chosen) delete lib.held[id];
  if (hold) for (const id of rest) lib.held[id] = 1;
  releaseSettled(lib, curve);
}

/** Leave a whole group as it is on MAL and come back to it later. */
export function skipGroup(lib, id) {
  const g = lib.groups.find((x) => x.includes(id));
  if (!g) return;
  remember(lib);
  for (const x of g) lib.held[x] = 1;
}

export function undoSplit(lib) {
  const last = lib.undo.pop();
  if (!last) return;
  lib.groups = last.groups ?? last; // older versions stored only the groups
  lib.held = last.held ?? {};
}

// ---------- placing a show against five others ----------

export function startPlacing(lib, id, score) {
  remove(lib, id);
  lib.placing.push({ id, cat: score, dir: 0, above: null, below: null, seen: [], round: null });
}

const pick = (list, rand) => list[Math.floor(rand() * list.length)];
const nearEdge = (list) => (list.length >= 20 ? 10 : 5);

/** Makes sure the first waiting show has a set of rivals. */
export function ensureRound(lib, curve, rand = Math.random) {
  const p = lib.placing[0];
  if (!p) return;
  const order = orderOf(lib);
  if (p.round?.length && p.round.every((id) => order.includes(id))) return;
  if (!order.length) { lib.placing.shift(); lib.groups.push([p.id]); return ensureRound(lib, curve, rand); }
  const t = targets(order, curve);
  const cats = [...new Set(order.map((id) => t[id]))];
  p.cat = cats.reduce((a, b) => (Math.abs(b - p.cat) < Math.abs(a - p.cat) ? b : a));
  const at = (c) => order.filter((id) => t[id] === c);
  const fresh = (list) => { const f = list.filter((id) => !p.seen.includes(id)); return f.length ? f : list; };
  const above = at(Math.min(...cats.filter((c) => c > p.cat)));
  const below = at(Math.max(...cats.filter((c) => c < p.cat)));
  const own = at(p.cat);
  const third = own.length / 3;
  const mids = own.length <= 3 ? own
    : [0, 1, 2].map((i) => pick(fresh(own.slice(Math.round(i * third), Math.round((i + 1) * third))), rand));
  p.round = [
    ...(above.length ? [pick(fresh(above.slice(-nearEdge(above))), rand)] : []),
    ...mids,
    ...(below.length ? [pick(fresh(below.slice(0, nearEdge(below))), rand)] : []),
  ];
}

/** ranking = the new show and its rivals, best first. Returns true once it has a place. */
export function settleRound(lib, ranking, curve, rand = Math.random) {
  const p = lib.placing[0];
  if (!p?.round || ranking.length !== p.round.length + 1 || !ranking.includes(p.id) || !p.round.every((id) => ranking.includes(id))) return false;
  const rivals = ranking.filter((id) => id !== p.id);

  // Put the rivals back into the same slots, in the order you chose.
  const order = orderOf(lib);
  const slots = rivals.map((id) => order.indexOf(id)).sort((a, b) => a - b);
  slots.forEach((s, i) => { order[s] = rivals[i]; });
  let k = 0;
  lib.groups = lib.groups.map((g) => g.map(() => order[k++]));
  lib.undo = [];

  const t = targets(order, curve);
  const scores = order.map((id) => t[id]);
  const pos = ranking.indexOf(p.id);
  const higher = scores.filter((c) => c > p.cat);
  const lower = scores.filter((c) => c < p.cat);
  p.seen.push(...rivals);
  if (pos === 0 && p.dir >= 0 && higher.length) {
    Object.assign(p, { dir: 1, cat: Math.min(...higher), below: rivals[0], round: null });
  } else if (pos === rivals.length && p.dir <= 0 && lower.length) {
    Object.assign(p, { dir: -1, cat: Math.max(...lower), above: rivals.at(-1), round: null });
  } else {
    const i = order.indexOf(rivals[pos - 1] ?? p.above);
    let j = order.indexOf(rivals[pos] ?? p.below);
    if (j < 0) j = order.length;
    if (j <= i) j = i + 1;
    lib.placing.shift();
    insertAt(lib, p.id, Math.floor((i + j + 1) / 2));
    ensureRound(lib, curve, rand);
    return true;
  }
  ensureRound(lib, curve, rand);
  return false;
}

/** Skip the comparison: drop it in the middle of the score it's at. */
export function placeInMiddle(lib, curve) {
  const p = lib.placing.shift();
  if (!p) return;
  const order = orderOf(lib);
  const t = targets(order, curve);
  const above = order.filter((id) => t[id] > p.cat).length;
  const same = order.filter((id) => t[id] === p.cat).length;
  insertAt(lib, p.id, above + Math.floor(same / 2));
  ensureRound(lib, curve);
}

// ---------- syncing ----------

/** A score you gave on MAL or in the extension. */
export function giveScore(lib, id, score, jokes) {
  const e = lib.entries[id];
  e.raw = score;
  e.joke = false;
  if (score === 10 && jokes && lib.jokesDone) { remove(lib, id); e.joke = true; }
  else if (lib.applied) startPlacing(lib, id, score);
  else addByRaw(lib, id);
}

/** Fold a fresh copy of the MAL list into the library. */
export function reconcile(lib, items, jokes = true) {
  const first = !lib.lastSync;
  const seen = new Set();
  const result = { added: [], rescored: [], newlyUnrated: [], toPlace: [] };
  const before = new Set(lib.unrated.map((u) => u.id));
  const unrated = [];

  for (const it of items) {
    const e = lib.entries[it.id];
    if (it.score > 0) {
      seen.add(it.id);
      // A score we didn't write is one you just gave. Right after loading a
      // backup we can't tell, so the backup's scores win.
      const yours = !e || (!lib.adopt && it.score !== e.mal && it.score !== e.pending);
      lib.entries[it.id] = { raw: it.score, joke: false, ...e, title: it.title, mean: it.mean, pic: it.pic, mal: it.score, pending: null };
      if (yours) {
        giveScore(lib, it.id, it.score, jokes);
        result[e ? "rescored" : "added"].push(it.id);
        if (lib.placing.some((p) => p.id === it.id)) result.toPlace.push(it.title);
      }
    } else if (e && e.mal === 0) {
      seen.add(it.id); // rated in the extension, write hasn't landed yet
    } else if (it.status === "completed") {
      if (first) lib.dismissed[it.id] = 1; // don't nag about the back catalogue
      if (!lib.dismissed[it.id]) {
        unrated.push({ id: it.id, title: it.title, mean: it.mean, pic: it.pic });
        if (!before.has(it.id)) result.newlyUnrated.push(it.title);
      }
    }
  }
  for (const id of Object.keys(lib.entries).map(Number)) {
    if (!seen.has(id)) { remove(lib, id); delete lib.entries[id]; }
  }
  lib.unrated = unrated;
  lib.adopt = false;
  return result;
}

export function validLib(l) {
  const score = (x, min) => Number.isInteger(x) && x >= min && x <= 10;
  if (!l || typeof l.entries !== "object" || !l.entries || !Array.isArray(l.groups) || !l.groups.every(Array.isArray) || !Array.isArray(l.placing)) return false;
  const ids = [...l.groups.flat(), ...l.placing.map((p) => p?.id), ...Object.keys(l.entries).map(Number).filter((id) => l.entries[id]?.joke)];
  return ids.length === Object.keys(l.entries).length && new Set(ids).size === ids.length &&
    ids.every((id) => { const e = l.entries[id]; return Number.isInteger(id) && e && typeof e.title === "string" && score(e.raw, 1) && score(e.mal, 0); });
}
