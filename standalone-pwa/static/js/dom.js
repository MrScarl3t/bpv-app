// Kleine DOM-helpers.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function autosize(ta) {
  const fit = () => { ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight + 2}px`; };
  ta.addEventListener("input", fit);
  requestAnimationFrame(fit);
  return ta;
}

export function toast(msg, ms = 2500) {
  let t = document.getElementById("toast");
  if (!t) {
    t = h("div", { id: "toast", class: "toast", role: "status", onclick: () => t.classList.remove("show") });
    document.body.append(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), ms);
}

/**
 * Eigen 2-staps bevestiging (geen window.confirm: wordt in de HA-app WebView soms geblokkeerd).
 * opts: { titel, wat, knop?, extra?: label van een (standaard uitgevinkt) vakje }
 * → Promise<{ ok: boolean, extra: boolean }>
 */
export function confirmTwoStep({ titel, wat, knop = "Definitief resetten", extra = null, stap2 = null }) {
  return new Promise((resolve) => {
    let extraBox = null;
    const close = (ok) => { back.remove(); document.removeEventListener("keydown", onKey); resolve({ ok, extra: !!(extraBox && extraBox.checked) }); };
    const onKey = (e) => { if (e.key === "Escape") close(false); };
    document.addEventListener("keydown", onKey);
    const modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true" });
    const back = h("div", { class: "modal-backdrop", onclick: (e) => { if (e.target === back) close(false); } }, modal);
    const fill = (...kids) => modal.replaceChildren(...kids.filter(Boolean));

    function step1() {
      fill(
        h("div", { class: "modal-icon" }, "⚠️"),
        h("h2", {}, titel),
        h("p", {}, wat),
        extra ? h("label", { class: "check-item" }, (extraBox = h("input", { type: "checkbox" })), h("span", {}, extra)) : null,
        h("button", { class: "btn btn-secondary block", type: "button", onclick: step2 }, "Doorgaan naar wissen"),
        h("button", { class: "btn btn-ghost block", type: "button", onclick: () => close(false) }, "Annuleren"));
    }
    function step2() {
      const keepExtra = extraBox && extraBox.checked;
      fill(
        h("div", { class: "modal-icon" }, "🛑"),
        h("h2", {}, "Weet je het echt zeker?"),
        h("p", {}, stap2 || "Dit zet de inhoud terug naar leeg/standaard."),
        keepExtra ? h("p", { class: "danger" }, "Let op: ook foto's en handtekeningen worden verwijderd.") : null,
        h("button", { class: "btn btn-danger block", type: "button", onclick: () => close(true) }, knop),
        h("button", { class: "btn btn-ghost block", type: "button", onclick: () => close(false) }, "Annuleren"));
      if (extraBox) extraBox.checked = keepExtra;
    }
    step1();
    document.body.append(back);
  });
}

export function isEmptyValue(v) {
  return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

export function fileUrl(rel, bust) {
  return `./files/${rel}${bust ? `?v=${bust}` : ""}`;
}
