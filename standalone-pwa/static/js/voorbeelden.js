// Werkvloer-blok bovenaan elke opdracht: keuzelijst met 5 praktijkvoorbeelden. De stap-voor-stap guide is standaard
// ingeklapt en verschijnt alleen na een klik op de guide-knop.
import { h, toast } from "./dom.js";
import { nenBlock } from "./nen.js";

export const voorbeeldKey = (st) => `${st.id.toLowerCase()}_voorbeeld`;

/** Het gekozen voorbeeld van een opdracht (of null). Ook gebruikt door de Gemini-export. */
export function chosenVoorbeeld(st, task) {
  const id = ((task && task.checklist) || {})[voorbeeldKey(st)];
  return (st.checklist.voorbeelden || []).find((v) => v.id === id) || null;
}

const list = (items) => h("ul", { class: "vb-list" }, items.map((x) => h("li", {}, x)));

function guideBody(vb) {
  const setup = vb.ideale_setup;
  return [
    h("h4", {}, "🎯 Situatie en doel"),
    h("p", {}, vb.situatie_en_doel),
    nenBlock(vb.nen_regels, { kop: "📐 Toepasselijke NEN-regels voor deze klus" }),
    h("h4", {}, "🧰 Ideale setup (voorbereiding vóór je begint)"),
    h("div", { class: "vb-setup" },
      h("div", {}, h("strong", {}, "📏 Gereedschap & meetinstrumenten"), list(setup.gereedschap)),
      h("div", {}, h("strong", {}, "🔌 Materialen & componenten"), list(setup.materialen)),
      h("div", {}, h("strong", {}, "🦺 Documenten & PBM's"), list(setup.documenten_pbm))),
    h("h4", {}, "🪜 Stappenplan"),
    h("ol", { class: "vb-steps" }, vb.stappenplan.map((s) =>
      h("li", {}, h("strong", {}, `Stap ${s.stap} — ${s.titel}`), h("p", {}, s.tekst),
        s.tip ? h("p", { class: "vb-tip small" }, `💡 Tip: ${s.tip}`) : null))),
    h("h4", {}, "📸 Foto-checklist"),
    h("ol", { class: "vb-list" }, vb.foto_checklist.map((x) => h("li", {}, x))),
    h("h4", {}, "💡 Kleine praktijktips (van ervaren monteurs)"),
    h("ul", { class: "vb-list vb-tips" }, (vb.praktijktips || []).map((x) => h("li", {}, x))),
  ];
}

export function voorbeeldenCard(ctx, { onFilled } = {}) {
  const st = ctx.schemaTask;
  const voorbeelden = st.checklist.voorbeelden || [];
  if (!voorbeelden.length) return null;
  const key = voorbeeldKey(st);
  const startVraag = st.checklist.vragen.find((q) => q.id === `${st.id.toLowerCase()}_v2`);
  const chosen = () => voorbeelden.find((v) => v.id === ctx.task.checklist[key]) || null;

  const select = h("select", { class: "input", id: "voorbeeld-select", "aria-label": "Praktijkvoorbeeld kiezen" },
    h("option", { value: "" }, "Geen voorbeeld gekozen"),
    voorbeelden.map((v) => h("option", { value: v.id }, v.titel)));
  const guide = h("div", { class: "vb-guide", id: "voorbeeld-guide", hidden: true });
  const toggle = h("button", { class: "btn btn-secondary", type: "button", "aria-expanded": "false", "aria-controls": "voorbeeld-guide" });
  const fill = h("button", { class: "btn btn-primary", type: "button" }, "⚡ Zet klusomschrijving in opdracht");
  const actions = h("div", { class: "row gap vb-actions", hidden: true }, toggle, fill);

  function show(open) {
    ctx.voorbeeldOpen = open;
    guide.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "🙈 Verberg stap-voor-stap guide ▴" : "📖 Toon stap-voor-stap guide & ideale setup ▾";
  }

  function refresh() {
    const vb = chosen();
    select.value = vb ? vb.id : "";
    actions.hidden = !vb;
    guide.replaceChildren(...(vb ? guideBody(vb) : []));
    show(!!vb && !!ctx.voorbeeldOpen);
  }

  select.addEventListener("change", () => {
    ctx.voorbeeldOpen = false;  // een ander voorbeeld start altijd ingeklapt
    ctx.save({ checklist: { [key]: select.value } });
    refresh();
  });
  toggle.addEventListener("click", () => show(guide.hidden));
  fill.addEventListener("click", async () => {
    const vb = chosen();
    if (!vb || !startVraag) return;
    const huidig = String(ctx.task.checklist[startVraag.id] ?? "").trim();
    if (huidig.includes(vb.klus)) { toast("Deze klusomschrijving staat er al"); return; }
    await ctx.save({ checklist: { [startVraag.id]: huidig ? `${huidig} — ${vb.klus}` : vb.klus } });
    toast("Klusomschrijving ingevuld ✓");
    if (onFilled) onFilled();
  });

  refresh();
  return h("section", { class: "card voorbeeld-card" },
    h("h3", {}, "💡 Praktijkvoorbeeld & stap-voor-stap guide"),
    h("p", { class: "small muted" }, "Kies een voorbeeld dat bij jouw klus past. De guide blijft dicht tot je hem zelf opent."),
    nenBlock(st.checklist.toepasselijke_nen),
    select, actions, guide);
}
