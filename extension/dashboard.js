import { send, el, cover, rateQueue, ago, tile, dropBox } from "./ui.js";
import { finalScores, changes, curveOf, orderOf, nextSplit } from "./core.js";
const $ = (id) => document.getElementById(id);
let s;
let curve;
let shown = 100;
let dragging = false;

async function act(type, data) {
  s = await send(type, data);
  if (!dragging) curve = curveOf(s.settings);
  render();
}

function render() {
  const { lib } = s;
  const err = s.failed || s.error;
  $("error").hidden = !err;
  $("error").textContent = err || "";
  $("setup").hidden = s.connected;
  $("setupTitle").textContent = s.user ? "Reconnect to MyAnimeList" : "Connect to MyAnimeList";
  $("sync").hidden = !s.connected;
  $("sync").disabled = s.busy;
  $("status").textContent = s.job ? `Updating MyAnimeList: ${s.job.done} of ${s.job.total}`
    : s.busy ? "Checking your list…"
    : s.connected && lib.lastSync ? `${s.user}, synced ${ago(lib.lastSync)}` : "";
  progress();
  $("rateBox").hidden = !s.connected || !lib.unrated.length;
  $("queue").replaceChildren(...rateQueue(s, act, 6));
  $("app").hidden = !s.connected || !Object.keys(lib.entries).length;
  if (!$("app").hidden) renderCurve();
  if (s.connected && lib.lastSync && !Object.keys(lib.entries).length) $("status").textContent = "No scored shows on your list yet.";
}

// The window opens as soon as scores start changing and stays to say how it went.
let watching = null; // start time of the job on screen
let hidden = null; // start time of a job whose window you hid
function progress() {
  const box = $("progress");
  const job = s.job;
  if (job && hidden !== job.started) watching = job.started;
  const result = !job && s.lastJob?.started === watching ? s.lastJob : null;
  if (!watching || !(job || result)) return;
  const j = job ?? result;
  const all = `${j.total} score${j.total === 1 ? "" : "s"}`;
  $("pBar").max = j.total || 1;
  $("pBar").value = j.done;
  $("pStop").hidden = $("pHide").hidden = !job;
  $("pDone").hidden = !!job;
  if (job) {
    const left = Math.ceil(((Date.now() - job.started) / job.done) * (job.total - job.done) / 1000);
    $("pTitle").textContent = job.mode === "restore" ? "Putting your own scores back…" : "Updating MyAnimeList. Please wait…";
    $("pCount").textContent = `${job.done} of ${all}` + (job.done < 3 ? "" : left < 60 ? ", less than a minute left" : `, about ${Math.ceil(left / 60)} min left`);
    $("pNow").textContent = job.now ? `Now changing: ${job.now}` : "";
    $("pNote").textContent = "Scores are changed one at a time. Keep your browser open and don't edit your list on MAL until this finishes. You can use other tabs.";
  } else {
    $("pTitle").textContent = result.error ? "The update didn't finish" : result.stopped ? "Update stopped" : "All done!";
    $("pCount").textContent = result.error || result.stopped ? `${result.done} of ${all} changed.` : `${result.done} score${result.done === 1 ? "" : "s"} changed on MyAnimeList.`;
    $("pNow").textContent = result.skipped ? `${result.skipped} skipped, because MAL couldn't find them on your list.` : "";
    $("pNote").textContent = result.error ? `${result.error} The changes already made are saved, so you can update again to carry on.`
      : result.stopped ? "The changes already made are saved. Update again whenever you want to carry on."
      : "Refresh your list on MAL to see the new scores.";
  }
  if (!box.open) box.showModal();
}

function renderCurve() {
  const { lib } = s;
  const t = finalScores(lib, curve);
  const diff = changes(lib, curve);
  const n = Object.keys(lib.entries).length;
  const askJokes = s.settings.jokes && !lib.jokesDone && Object.values(lib.entries).some((e) => e.raw === 10);
  const askTens = !s.settings.jokes && !lib.jokesDone && !lib.applied && !s.settings.tensAsked;
  const heldIds = Object.keys(lib.held);
  if (!heldIds.length) onSkipped = false;
  let step = askJokes || askTens ? null : nextSplit(lib, curve, onSkipped);
  if (!step && onSkipped) { onSkipped = false; step = nextSplit(lib, curve); }
  if (!dragging) { $("mean").value = curve.mean; $("sd").value = curve.sd; }
  $("meanOut").textContent = curve.mean.toFixed(1);
  $("sdOut").textContent = curve.sd.toFixed(1);
  $("summary").textContent = diff.length ? `${diff.length} of ${n} scores would change.` : heldIds.length ? "Nothing to change right now." : `All ${n} scores fit this curve.`;
  $("apply").textContent = diff.length ? `Update ${diff.length} score${diff.length === 1 ? "" : "s"} on MAL` : "Nothing to update";
  $("apply").hidden = !!s.job;
  $("apply").disabled = s.busy || !diff.length || askTens || askJokes || !!lib.placing.length;
  $("undecided").hidden = !!s.job || !(askTens || askJokes || lib.placing.length || heldIds.length || (step && !lib.applied));
  $("undecided").textContent = askTens || askJokes ? "Answer the question about 10s first." : lib.placing.length ? "Finish placing your new show first."
    : step && !onSkipped && !lib.applied ? `${step.left} choice${step.left === 1 ? "" : "s"} left below. If you update now, the MAL community average makes them.${heldIds.length ? ` ${skippedNote(heldIds.length)}` : ""}`
    : heldIds.length ? skippedNote(heldIds.length) : "";
  $("tenBox").hidden = !askTens;
  $("jokeMode").checked = s.settings.jokes;
  $("jokeMode").disabled = s.busy;
  $("stop").hidden = !s.job;
  for (const id of ["mean", "sd", "restore", "import", "disconnect"]) $(id).disabled = s.busy;
  $("auto").checked = s.settings.auto;
  $("autoNote").textContent = !lib.applied ? "Starts after your first update."
    : `Using centre ${lib.applied.mean.toFixed(1)}, spread ${lib.applied.sd.toFixed(1)}. Bigger shake-ups wait for your review.`;
  chart(lib, t);
  jokes(lib, askJokes);
  placing(lib);
  sorting(lib, step, heldIds.length, askTens || askJokes);
  rows(lib, t);
}

const svg = (tag, attrs, text) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

function chart(lib, t) {
  const now = Array(10).fill(0);
  const after = Array(10).fill(0);
  for (const [id, e] of Object.entries(lib.entries)) {
    if (e.mal) now[e.mal - 1]++;
    if (t[id]) after[t[id] - 1]++;
  }
  const W = 640, H = 300, base = 262, slot = W / 10;
  const top = Math.max(...now, ...after, 1);
  const y = (v) => base - (v / top) * 225;
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Shows per score. Now: ${now.join(", ")}. After: ${after.join(", ")}.` });
  root.append(svg("line", { x1: 0, x2: W, y1: base, y2: base, class: "axis" }));
  for (let i = 0; i < 10; i++) {
    const g = svg("g", {});
    g.append(svg("title", {}, `Score ${i + 1}: ${now[i]} now, ${after[i]} after`));
    g.append(svg("rect", { x: i * slot, y: 0, width: slot, height: base, fill: "transparent" }));
    const bar = (v, x, cls) => v && g.append(svg("rect", { x, y: y(v), width: 23, height: base - y(v), rx: 3, class: cls }));
    bar(now[i], i * slot + 8, "now");
    bar(after[i], i * slot + 33, "after");
    if (after[i]) g.append(svg("text", { x: i * slot + 44.5, y: y(after[i]) - 6, class: "val" }, after[i]));
    g.append(svg("text", { x: i * slot + slot / 2, y: base + 24, class: "tick" }, i + 1));
    root.append(g);
  }
  $("chart").replaceChildren(root);
}

const shows = (n) => `${n} show${n === 1 ? "" : "s"}`;

// Redrawing while you drag would drop the tile, so these boxes only redraw
// when their content changes.
function redraw(box, key, build) {
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...build());
}

let jokeIds = null;
function jokes(lib, ask) {
  $("jokeBox").hidden = !ask;
  if (!ask) { jokeIds = null; return; }
  const tens = Object.keys(lib.entries).map(Number).filter((id) => lib.entries[id].raw === 10);
  jokeIds ??= new Set(tens.filter((id) => lib.entries[id].joke));
  const move = (id, joke) => { if (tens.includes(id)) { if (joke) jokeIds.add(id); else jokeIds.delete(id); jokes(lib, true); } };
  const box = (title, joke) => dropBox({ className: "zone" }, (id) => move(id, joke),
    el("h3", { textContent: title }),
    el("div", { className: "tiles" }, ...tens.filter((id) => jokeIds.has(id) === joke).map((id) => tile(id, lib.entries[id], () => move(id, !joke)))));
  redraw($("jokes"), JSON.stringify([tens, [...jokeIds]]), () => [
    box("Real favourites", false), el("div", { className: "line" }), box("Jokes, stay at 10", true),
    el("button", { className: "primary", textContent: "Save", onclick: () => act("jokes", { ids: [...jokeIds] }) })]);
}

let sortOpen = false;
let onSkipped = false; // working through the groups you skipped
const skippedNote = (n) => `${shows(n)} you skipped ${n === 1 ? "keeps its" : "keep their"} current score.`;
let picked = { key: "", ids: [] };
function sorting(lib, step, heldCount, waiting) {
  const optional = !!lib.applied;
  const back = lib.undo.length > 0;
  $("openSort").hidden = !optional || !step || sortOpen;
  $("openSort").textContent = step ? `Settle ${step.left} borderline split${step.left === 1 ? "" : "s"} yourself` : "";
  const goBack = heldCount && !onSkipped && !s.job ? el("button", { textContent: `Go back to ${shows(heldCount)} you skipped`, onclick: () => { onSkipped = true; sortOpen = true; renderCurve(); } }) : null;
  $("sortBox").hidden = waiting || (optional ? !(heldCount || (sortOpen && (step || back))) : !(step || back || heldCount));
  if ($("sortBox").hidden) return;
  const undo = () => back ? el("button", { textContent: "Undo last choice", onclick: () => act("undo") }) : null;
  if (!step || (optional && !sortOpen)) {
    redraw($("sort"), `done${lib.undo.length},${heldCount},${!!s.job}`, () => [
      el("h2", { textContent: heldCount ? `${shows(heldCount)} left for later` : "Every show is sorted" }),
      el("p", { className: "muted", textContent: heldCount ? "Skipped shows keep the score they have on MAL, so your curve won't be exact until you sort them. Everything else is ready to update." : "Check the chart, then update your scores on MAL." }),
      el("div", { className: "row" }, goBack, undo())]);
    return;
  }
  const key = JSON.stringify([step.ids, step.dir, step.count]);
  if (picked.key !== key) {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem("picked")); } catch { /* start fresh */ }
    picked = kept?.key === key ? kept : { key, ids: [] };
  }
  const move = (id, on) => {
    if (!step.ids.includes(id)) return;
    picked.ids = picked.ids.filter((x) => x !== id);
    if (on) {
      if (picked.ids.length >= step.count) return flash();
      picked.ids.push(id);
    }
    keep();
  };
  const keep = () => {
    try { localStorage.setItem("picked", JSON.stringify(picked)); } catch { /* only a convenience */ }
    sorting(lib, step, heldCount, waiting);
  };
  const flash = () => { const c = $("sort").querySelector(".counter"); c?.animate([{ transform: "scale(1.15)" }, { transform: "none" }], 250); };
  redraw($("sort"), key + JSON.stringify(picked.ids) + lib.undo.length + heldCount, () => {
    const up = step.dir === "up";
    const rest = step.ids.filter((id) => !picked.ids.includes(id));
    const raws = [...new Set(step.ids.map((id) => lib.entries[id].raw))];
    const others = step.ids.length - step.count;
    const need = step.count - picked.ids.length;
    const pool = dropBox({ className: "zone" }, (id) => move(id, false),
      el("h3", { textContent: step.restScores.length === 1 ? `Becoming ${step.restScores[0]}` : "Sorted in the next steps" }),
      el("div", { className: "tiles" }, ...rest.map((id) => tile(id, lib.entries[id], () => move(id, true)))));
    const target = dropBox({ className: `zone target ${step.dir}` }, (id) => move(id, true),
      el("h3", {}, up ? `Moving up to ${step.to} ` : `Moving down to ${step.to} `, el("span", { className: "counter", textContent: `${picked.ids.length} of ${step.count}` })),
      picked.ids.length ? el("div", { className: "tiles" }, ...picked.ids.map((id) => tile(id, lib.entries[id], () => move(id, false))))
        : el("p", { className: "muted", textContent: "Click shows or drag them here." }));
    const line = el("div", { className: "line" });
    return [
      el("h2", { textContent: up ? `Pick the best ${step.count} to move up to ${step.to}` : `Pick the weakest ${step.count} to move down to ${step.to}` }),
      el("p", { className: "muted", textContent: `You scored ${raws.length === 1 ? `these ${shows(step.ids.length)} ${raws[0]}` : `these ${shows(step.ids.length)} between ${Math.min(...raws)} and ${Math.max(...raws)}`}. The other ${others} ${step.restScores.length === 1 ? `become${others === 1 ? "s" : ""} ${step.restScores[0]}` : "get sorted next"}. ${step.left} ${onSkipped ? "skipped " : ""}choice${step.left === 1 ? "" : "s"} left.` }),
      ...(up ? [target, line, pool] : [pool, line, target]),
      el("div", { className: "row actions" },
        el("button", { className: "primary", textContent: need ? `Pick ${need} more` : "Save and continue", disabled: need > 0, onclick: () => act("split", { ids: picked.ids, dir: step.dir }) }),
        need ? el("button", { textContent: `Fill ${need === step.count ? "them" : "the rest"} by community average`, onclick: () => {
          picked.ids.push(...(up ? rest : [...rest].reverse()).slice(0, need));
          keep();
        } }) : null, undo()),
      el("div", { className: "row actions" },
        need && picked.ids.length ? el("button", { textContent: `Move only ${picked.ids.length === 1 ? "this 1" : `these ${picked.ids.length}`}, leave the rest unchanged`, onclick: () => { onSkipped = false; act("split", { ids: picked.ids, dir: step.dir, hold: true }); } }) : null,
        onSkipped ? el("button", { textContent: "Leave these for later", onclick: () => { onSkipped = false; sortOpen = false; renderCurve(); } })
          : el("button", { textContent: `Skip, leave all ${step.ids.length} unchanged`, onclick: () => act("skip", { id: step.ids[0] }) }),
        goBack),
    ];
  });
}

let line = { key: "", ids: [] };
function placing(lib) {
  const p = lib.placing[0];
  const show = !!p?.round && !!lib.applied;
  $("placeBox").hidden = !show;
  if (!show) return;
  const key = JSON.stringify([p.id, p.round]);
  if (line.key !== key) {
    const ids = [...p.round];
    ids.splice(Math.ceil(ids.length / 2), 0, p.id);
    line = { key, ids };
  }
  $("placeTitle").textContent = `Where does ${lib.entries[p.id].title} belong?`;
  $("placeNote").textContent = p.dir > 0 ? `It came out on top, so it moves up to face the ${p.cat}s. Put these in order, best first.`
    : p.dir < 0 ? `It came last, so it moves down to face the ${p.cat}s. Put these in order, best first.`
    : `Drag these into order, best first. If you move the others, their scores can change too.`;
  const to = (id, at) => {
    if (!line.ids.includes(id)) return;
    line.ids = line.ids.filter((x) => x !== id);
    line.ids.splice(at, 0, id);
    placing(lib);
  };
  redraw($("place"), key + line.ids + s.busy, () => [
    el("div", { className: "ranks" }, ...line.ids.map((id, i) => {
      const e = lib.entries[id];
      const row = dropBox({ className: `rank${id === p.id ? " new" : ""}`, draggable: true }, (from) => to(from, i),
        el("b", { textContent: i + 1 }), cover(e), el("span", { className: "name", textContent: e.title }),
        el("button", { textContent: "↑", "aria-label": `Move ${e.title} up`, disabled: i === 0, onclick: () => to(id, i - 1) }),
        el("button", { textContent: "↓", "aria-label": `Move ${e.title} down`, disabled: i === line.ids.length - 1, onclick: () => to(id, i + 1) }));
      row.ondragstart = (ev) => ev.dataTransfer.setData("text/plain", String(id));
      return row;
    })),
    el("div", { className: "row" },
      el("button", { className: "primary", textContent: "Save this order", disabled: s.busy, onclick: () => act("round", { ranking: line.ids }) }),
      el("button", { textContent: `Skip, put it in the middle of the ${p.cat}s`, disabled: s.busy, onclick: () => act("skipRound") }))]);
}

function rows(lib, t) {
  const q = $("find").value.trim().toLowerCase();
  const only = $("onlyChanging").checked;
  const jokeList = Object.keys(lib.entries).map(Number).filter((id) => lib.entries[id].joke);
  const ids = [...lib.placing.map((p) => p.id), ...jokeList, ...orderOf(lib)].filter((id) => (!q || lib.entries[id].title.toLowerCase().includes(q)) && (!only || lib.entries[id].mal !== t[id]));
  $("rows").replaceChildren(...ids.slice(0, shown).map((id) => {
    const e = lib.entries[id];
    return el("tr", {}, el("td", {}, el("a", { href: `https://myanimelist.net/anime/${id}`, target: "_blank", rel: "noreferrer", textContent: e.title })),
      el("td", { textContent: e.raw }), el("td", { textContent: e.mal || "–" }), el("td", { className: e.mal !== t[id] ? "changed" : "", textContent: t[id] ?? "…" }),
      el("td", { className: "acts" },
        lib.applied && !e.joke && t[id] ? el("button", { className: "link", textContent: "Compare again", disabled: s.busy, onclick: () => { act("compare", { id }); scrollTo({ top: 0, behavior: "smooth" }); } }) : null,
        s.settings.jokes && t[id] ? el("button", { className: "link", textContent: e.joke ? "Not a joke" : "Joke 10", disabled: s.busy, onclick: () => act("joke", { id, on: !e.joke }) }) : null));
  }));
  if (!ids.length) $("rows").replaceChildren(el("tr", {}, el("td", { colSpan: 5, className: "muted", textContent: "No shows match." })));
  $("more").hidden = ids.length <= shown;
}

function backup() {
  const blob = new Blob([JSON.stringify({ user: s.user, saved: new Date().toISOString(), lib: s.lib }, null, 1)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `geassian-score-distributor-backup-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

for (const id of ["mean", "sd"]) {
  $(id).oninput = () => { dragging = true; curve = { ...curve, [id]: Number($(id).value) }; renderCurve(); };
  $(id).onchange = async () => { dragging = false; await act("settings", { settings: { mean: curve.mean, sd: curve.sd } }); };
}
const preset = (jokes, gentle) => (jokes ? (gentle ? { mean: 6, sd: 1.6 } : { mean: 5, sd: 1.9 }) : gentle ? { mean: 7, sd: 1.3 } : { mean: 5.5, sd: 1.8 });
$("balanced").onclick = () => act("settings", { settings: preset(s.settings.jokes, false) });
$("gentle").onclick = () => act("settings", { settings: preset(s.settings.jokes, true) });
const useTen = (jokes) => act("settings", { settings: { jokes, tensAsked: true, ...preset(jokes, false) } });
$("tenReal").onclick = () => useTen(false);
$("tenJoke").onclick = () => useTen(true);
$("auto").onchange = (e) => act("settings", { settings: { auto: e.target.checked } });
$("jokeMode").onchange = (e) => act("settings", { settings: { jokes: e.target.checked, tensAsked: true } });
$("openSort").onclick = () => { sortOpen = true; renderCurve(); };
$("apply").onclick = () => {
  const n = changes(s.lib, curve).length;
  if (!confirm(`Change ${n} score${n === 1 ? "" : "s"} on your MyAnimeList?${s.lib.applied ? "" : " A backup of your current scores downloads first."}`)) return;
  if (!s.lib.applied) backup();
  act("apply");
};
$("restore").onclick = () => {
  const n = changes(s.lib, null).length;
  if (!n) return alert("MyAnimeList already shows your own scores.");
  if (confirm(`Put your own scores back on ${n} show${n === 1 ? "" : "s"}? Automatic updates stop until you update again.`)) act("restore");
};
$("pStop").onclick = () => act("stop");
$("pHide").onclick = () => $("progress").close();
$("pDone").onclick = () => $("progress").close();
$("progress").onclose = () => { hidden = watching; watching = null; };
$("stop").onclick = () => act("stop");
$("sync").onclick = () => { act("sync"); act("state"); };
$("disconnect").onclick = () => act("disconnect");
$("export").onclick = backup;
$("import").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const text = await e.target.files[0]?.text();
  e.target.value = "";
  let data = null;
  try { data = JSON.parse(text); } catch { /* the worker rejects it with a clear message */ }
  if (text != null) act("import", { backup: data });
};
$("connect").onsubmit = async (e) => {
  e.preventDefault();
  const b = e.submitter;
  b.disabled = true;
  await act("connect", { clientId: $("clientId").value.trim() });
  b.disabled = false;
};
$("redirect").textContent = chrome.identity.getRedirectURL();
$("copy").onclick = async () => { await navigator.clipboard.writeText($("redirect").textContent); $("copy").textContent = "Copied"; };
$("find").oninput = $("onlyChanging").onchange = () => { shown = 100; renderCurve(); };
$("more").onclick = () => { shown += 200; renderCurve(); };

let timer;
chrome.storage.onChanged.addListener(() => {
  timer ??= setTimeout(() => { timer = null; if (!dragging) act("state"); }, 400);
});
await act("state");
if (s.clientId) $("clientId").value = s.clientId;
