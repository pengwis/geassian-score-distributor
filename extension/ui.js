export async function send(type, data = {}) {
  return chrome.runtime.sendMessage({ type, ...data });
}

export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...kids.filter((k) => k != null));
  return n;
}

export const cover = (e, cls = "cover") =>
  e.pic?.startsWith("https://") ? el("img", { className: cls, src: e.pic, alt: "", loading: "lazy", draggable: false }) : el("span", { className: cls });

/** Cards for shows that are finished but have no score yet. */
export function rateQueue(state, act, limit) {
  return state.lib.unrated.slice(0, limit).map((u) =>
    el("li", { className: "rate" }, cover(u),
      el("div", {},
        el("strong", { textContent: u.title }),
        el("div", { className: "digits", role: "group", "aria-label": `Rate ${u.title}` },
          ...Array.from({ length: 10 }, (_, i) =>
            el("button", { textContent: i + 1, className: i === 9 && state.settings.jokes ? "jokeTen" : "", title: i === 9 && state.settings.jokes ? "Joke pick" : "", disabled: state.busy, onclick: () => act("rate", { id: u.id, raw: i + 1 }) }))),
        el("button", { className: "link", textContent: "Leave unrated", onclick: () => act("dismiss", { id: u.id }) }))));
}

export function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hr ago` : `${Math.round(h / 24)} days ago`;
}

/** A show you can click, or drag between boxes. */
export function tile(id, e, onclick) {
  return el("button", { className: "tile", draggable: true, title: e.title, "data-id": id, onclick,
    ondragstart: (ev) => { ev.dataTransfer.setData("text/plain", String(id)); ev.dataTransfer.effectAllowed = "move"; } },
  cover(e), el("span", { textContent: e.title }));
}

export function dropBox(props, onDrop, ...kids) {
  const box = el("div", { ...props,
    ondragover: (ev) => { ev.preventDefault(); box.classList.add("over"); },
    ondragleave: (ev) => { if (!box.contains(ev.relatedTarget)) box.classList.remove("over"); },
    ondrop: (ev) => { ev.preventDefault(); box.classList.remove("over"); onDrop(Number(ev.dataTransfer.getData("text/plain"))); } }, ...kids);
  return box;
}
