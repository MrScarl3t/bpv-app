// 📚 NEN-zoeker: zoekbare, offline kennisbank met de NEN-regels voor op de werkvloer (data: nen_regels.json),
// plus de klikbare NEN-badges die vanuit een opdracht of voorbeeld naar de juiste regel springen.
import { h, toast } from "./dom.js";

export const NEN_HASH = "#/nen";
export const nenHref = (id) => `${NEN_HASH}/${id}`;
const kort = (norm) => String(norm).split(" (")[0];

// ---------------- badges in de opdracht ----------------
export const nenBadge = (ref) => h("a", { class: "nen-badge", href: nenHref(ref.id), title: `${ref.norm} – ${ref.rubriek}` },
  `${kort(ref.norm)} · ${ref.titel}`);

/** Blokje "📐 Toepasselijke NEN-regels voor deze klus"; refs met waarom_hier krijgen die uitleg erbij. */
export function nenBlock(refs, { kop = "📐 Toepasselijke NEN-regels voor deze klus" } = {}) {
  if (!refs || !refs.length) return null;
  const metWaarom = refs.some((r) => r.waarom_hier);
  return h("div", { class: "nen-block" },
    h("h4", {}, kop),
    metWaarom
      ? h("ul", { class: "nen-why" }, refs.map((r) => h("li", {}, nenBadge(r), h("span", { class: "small" }, ` ${r.waarom_hier || ""}`))))
      : h("div", { class: "nen-badges" }, refs.map(nenBadge)));
}

// ---------------- zoeken ----------------
const FILTERS = [
  ["alle", "Alle"],
  ["nen1010", "⚡ NEN 1010 (Aanleg & Meten)"],
  ["nen3140", "🦺 NEN 3140 (Veilig werken)"],
  ["npr5310", "🔧 NPR 5310 (Praktijk)"],
  ["bijzonder", "🚿 Bijzondere ruimten"],
];
const NORMNUMMERS = new Set(["1010", "3140", "5310", "50110"]);
const fold = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Normnummers (1010, 3140, …) zoeken alleen in norm en rubriek; andere woorden overal. Alle woorden moeten passen. */
export function matchRegel(r, query) {
  const q = fold(query).trim();
  if (!q) return true;
  r._norm ??= fold(`${r.norm} ${r.rubriek}`);
  r._tekst ??= fold([r.norm, r.rubriek, r.titel, r.betekenis, r.eis, ...(r.trefwoorden || [])].join(" "));
  if (r._tekst.includes(q) && ![...NORMNUMMERS].includes(q)) return true;
  return q.split(/\s+/).every((t) => (NORMNUMMERS.has(t) ? r._norm.includes(t) : r._tekst.includes(t)));
}

export const inFilter = (r, f) => f === "alle" || (f === "bijzonder" ? r.bijzonder : r.groep === f);

export const kopieerTekst = (r) =>
  `${r.norm} – ${r.rubriek}: ${r.titel}. ${r.eis ? `Eis: ${r.eis}` : r.betekenis}`;

async function kopieer(tekst) {
  try {
    await navigator.clipboard.writeText(tekst);
  } catch (_) {
    const ta = h("textarea", { style: "position:fixed;opacity:0" });
    ta.value = tekst;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand && document.execCommand("copy");
    ta.remove();
    if (!ok) throw new Error("Kopiëren lukte niet");
  }
}

function regelKaart(r, focus) {
  const knop = h("button", { class: "btn btn-secondary small", type: "button" }, "📋 Kopieer voor verslag");
  knop.addEventListener("click", async () => {
    try { await kopieer(kopieerTekst(r)); toast("Normverwijzing gekopieerd ✓"); } catch (err) { toast(err.message, 4000); }
  });
  return h("article", { class: `card nen-card${focus ? " nen-focus" : ""}`, "data-id": r.id, id: `nen-${r.id}` },
    h("div", { class: "nen-norm" }, `${r.norm} · ${r.rubriek}`),
    h("h3", {}, r.titel),
    h("div", { class: "nen-label" }, "Wat betekent dit op de klus?"),
    h("p", {}, r.betekenis),
    r.eis ? h("div", { class: "nen-eis" }, h("div", { class: "nen-label" }, "Grenswaarde / Eis"), h("p", {}, r.eis)) : null,
    knop);
}

/** De zoekpagina. focus = id van een regel die geopend/gemarkeerd moet worden (badge-klik). */
export function nenView(regels, { focus = "" } = {}) {
  let filter = "alle";
  const input = h("input", {
    class: "input", type: "search", id: "nen-zoek", autocomplete: "off", "aria-label": "Zoek in de NEN-regels",
    placeholder: "Zoek op normnummer of trefwoord (1010, 3140, badkamer, aardlek …)",
  });
  const filters = h("div", { class: "chips nen-filters", role: "group", "aria-label": "Filter op norm" }, FILTERS.map(([key, label]) =>
    h("button", { type: "button", class: `chip-btn ${key === filter ? "on" : ""}`, "data-filter": key, "aria-pressed": String(key === filter), onclick: () => { filter = key; render(); } }, label)));
  const count = h("p", { class: "small muted", id: "nen-count", role: "status" });
  const lijst = h("div", { class: "nen-list" });

  function render() {
    filters.querySelectorAll("button").forEach((b) => {
      const on = b.dataset.filter === filter;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    const gevonden = regels.filter((r) => inFilter(r, filter) && matchRegel(r, input.value));
    count.textContent = `${gevonden.length} van ${regels.length} regels`;
    lijst.replaceChildren(...(gevonden.length
      ? gevonden.map((r) => regelKaart(r, r.id === focus && !input.value && filter === "alle"))
      : [h("p", { class: "card muted" }, "Niets gevonden. Probeer een ander woord of kies Alle.")]));
  }
  input.addEventListener("input", render);
  render();
  if (focus) setTimeout(() => { const el = lijst.querySelector(".nen-focus"); if (el) el.scrollIntoView({ block: "center" }); }, 60);

  return h("div", {},
    h("section", { class: "card" },
      h("h1", {}, "📚 NEN-zoeker"),
      h("p", { class: "small muted" }, "De belangrijkste NEN-regels voor op de werkvloer, in gewone taal. Werkt zonder internet."),
      input, filters, count),
    lijst);
}
