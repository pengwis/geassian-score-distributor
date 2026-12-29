import { send, rateQueue, ago } from "./ui.js";
const $ = (id) => document.getElementById(id);

async function act(type, data) {
  const s = await send(type, data);
  render(s);
  if (type === "rate" && s.lib.placing.length) { chrome.runtime.openOptionsPage(); window.close(); }
}
function render(s) {
  $("sync").hidden = !s.connected;
  $("sync").disabled = s.busy;
  $("status").textContent = !s.connected ? "Not connected to MyAnimeList yet."
    : s.job ? `Updating scores: ${s.job.done} of ${s.job.total}`
    : s.busy ? "Checking your list…"
    : s.lib.needsReview ? "Some score changes are waiting for your review in the dashboard."
    : s.lib.placing.length ? `${s.lib.entries[s.lib.placing[0].id].title} is waiting to be compared. Open the dashboard to place it.`
    : s.lib.unrated.length ? "Finished and waiting for a score:"
    : s.lib.lastSync ? `${Object.keys(s.lib.entries).length} scored shows. Synced ${ago(s.lib.lastSync)}.` : "Not synced yet.";
  $("bar").hidden = !s.job;
  if (s.job) { $("bar").max = s.job.total || 1; $("bar").value = s.job.done; }
  const err = s.failed || s.error;
  $("error").hidden = !err;
  $("error").textContent = err || "";
  $("queue").replaceChildren(...(s.connected ? rateQueue(s, act, 3) : []));
}
$("open").onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
$("sync").onclick = () => { act("sync"); act("state"); };
let t;
chrome.storage.onChanged.addListener(() => { clearTimeout(t); t = setTimeout(() => act("state"), 150); });
act("state");
