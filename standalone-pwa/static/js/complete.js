// Pop-up "Opdracht compleet! Opslaan op je telefoon?"
import { h, toast } from "./dom.js";

export function showCompleteDialog(ctx) {
  if (document.querySelector(".modal-backdrop")) return;
  const id = ctx.taskId;
  const name = `BPV_${id}_${ctx.schemaTask.korte_titel.replace(/[^A-Za-z0-9]+/g, "_")}.docx`;

  const close = () => { backdrop.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);

  const btn = (cls, text, fn) => h("button", {
    class: `btn ${cls} block`, type: "button",
    onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { await fn(); } catch (err) { toast(`Mislukt: ${err.message}`, 5000); }
      close();
    },
  }, text);

  const dialog = h("div", { class: "modal", role: "dialog", "aria-modal": "true" },
    h("div", { class: "modal-icon" }, "🎉"),
    h("h2", {}, "🎉 Opdracht compleet!"),
    h("p", {}, `${id} – ${ctx.schemaTask.korte_titel} is opgeslagen in Home Assistant. Ook opslaan op je telefoon?`),
    btn("btn-primary", "📄 Opslaan als Word (.docx) op apparaat", async () => {
      await ctx.save({ status: "klaar" }, true);
      await ctx.api.downloadBlob(`./api/export/task/${id}/docx`, name, { share: true });
    }),
    btn("btn-secondary", "🗜️ Volledige backup (.zip) downloaden", async () => {
      await ctx.save({ status: "klaar" }, true);
      await ctx.api.downloadBlob("./api/export/backup/zip", "", { share: true });
    }),
    btn("btn-ghost", "🏠 Alleen opslaan in Home Assistant", async () => {
      await ctx.save({ status: "klaar" }, true);
      toast("Opgeslagen in Home Assistant ✓");
    }),
  );
  const backdrop = h("div", { class: "modal-backdrop", onclick: (e) => { if (e.target === backdrop) close(); } }, dialog);
  document.body.append(backdrop);
}
