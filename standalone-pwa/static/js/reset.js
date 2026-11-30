// Resetten (veld / blok / opdracht) met 2-staps bevestiging, en renovatie-basis invullen.
import { h, confirmTwoStep, toast, isEmptyValue } from "./dom.js";

/** Voert een reset uit op de server (die maakt bij blok/opdracht eerst een backup) en werkt ctx.task bij. */
export async function doReset(ctx, { scope, values = [], checklist = [], media = false }) {
  await ctx.flush();
  const r = await ctx.api.postJSON(`./api/task/${ctx.taskId}/reset`, { scope, values, checklist, media });
  for (const k of Object.keys(ctx.task)) delete ctx.task[k];
  Object.assign(ctx.task, r.task);
  ctx.task.values ??= {};
  ctx.task.checklist ??= {};
  ctx.onChange();
  return r;
}

/** Klein ↺-knopje voor één veld/vraag. isSet() bepaalt of hij actief is. */
export function resetButton(ctx, { naam, values = [], checklist = [], isSet, after }) {
  const btn = h("button", { class: "reset-btn", type: "button", title: `${naam} resetten`, "aria-label": `${naam} resetten` }, "↺");
  btn.disabled = !isSet();
  ctx.listeners.push(() => { btn.disabled = !isSet(); });
  btn.addEventListener("click", async () => {
    const { ok } = await confirmTwoStep({ titel: "Veld resetten", wat: `Je wist de inhoud van: "${naam}".` });
    if (!ok) return;
    try {
      await doReset(ctx, { scope: "veld", values, checklist });
      toast("Veld gereset");
      after && after();
    } catch (err) { toast(`Reset mislukt: ${err.message}`, 5000); }
  });
  return btn;
}

/** Knop "↺ Blok resetten" (foto's en handtekeningen blijven altijd staan). */
export function blockResetButton(ctx, { naam, values = [], checklist = [], after }) {
  return h("button", {
    class: "btn btn-ghost small danger", type: "button",
    onclick: async () => {
      const { ok } = await confirmTwoStep({
        titel: "Blok resetten",
        wat: `Je wist alle ingevulde tekst in blok "${naam}". Foto's en handtekeningen blijven staan. Er wordt eerst automatisch een backup gemaakt.`,
      });
      if (!ok) return;
      try {
        const r = await doReset(ctx, { scope: "blok", values, checklist });
        toast(`Blok gereset (backup: ${r.backup || "–"})`, 4000);
        after && after();
      } catch (err) { toast(`Reset mislukt: ${err.message}`, 5000); }
    },
  }, "↺ Blok resetten");
}

export function taskResetCard(ctx, after) {
  return h("div", { class: "card danger-zone" },
    h("h3", {}, "🔄 Opdracht resetten"),
    h("p", { class: "small muted" }, "Zet de hele opdracht terug naar leeg. Er wordt eerst automatisch een backup gemaakt."),
    h("button", {
      class: "btn btn-ghost block danger", type: "button",
      onclick: async () => {
        const { ok, extra } = await confirmTwoStep({
          titel: `Hele opdracht ${ctx.taskId} resetten`,
          wat: `Alle antwoorden, verslagvelden en AI-voorstellen van ${ctx.taskId} – ${ctx.schemaTask.korte_titel} worden gewist.`,
          extra: "Ook foto's en handtekeningen verwijderen",
        });
        if (!ok) return;
        try {
          const r = await doReset(ctx, { scope: "opdracht", media: extra });
          toast(`Opdracht gereset (backup: ${r.backup || "–"})`, 4000);
          after && after();
        } catch (err) { toast(`Reset mislukt: ${err.message}`, 5000); }
      },
    }, "↺ Hele opdracht resetten"));
}

/** Lege velden vullen met de renovatie-basis uit het schema; overschrijft nooit eigen invoer. */
export function fillBasis(ctx, fields) {
  const values = {};
  for (const f of fields) {
    if (f.basis === undefined) continue;
    const cur = ctx.task.values[f.id];
    const empty = f.type === "table"
      ? isEmptyValue(cur) || JSON.stringify(cur) === JSON.stringify(f.default_value)
      : isEmptyValue(cur) || (typeof cur === "string" && !cur.trim());
    if (empty) values[f.id] = JSON.parse(JSON.stringify(f.basis));
  }
  const n = Object.keys(values).length;
  if (n) ctx.save({ values });
  toast(n ? `${n} lege velden ingevuld – vul de gele [aanvullen]-stukken aan` : "Geen lege velden om in te vullen");
  return n;
}
