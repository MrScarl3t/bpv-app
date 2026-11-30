// Gedeelde invoer-widgets: foto (camera) en handtekening.
import { h, fileUrl, toast, autosize, confirmTwoStep } from "./dom.js";
import { createSignaturePad } from "./signature.js";

/**
 * Suggestie-chips onder een veld. mode: "text" (toevoegen met "; "), "textarea" (nieuwe regel), "table" (nieuwe rij).
 * get() → huidige waarde, set(v) → opslaan + hertekenen.
 */
export function chips(suggestions, { mode, get, set, columns }) {
  if (!suggestions || !suggestions.length) return null;
  const has = (s) => {
    const v = get();
    if (mode === "table") return Array.isArray(v) && v.some((r) => Object.values(r || {}).some((x) => String(x || "").includes(s)));
    return typeof v === "string" && v.includes(s);
  };
  return h("div", { class: "sug-chips" }, suggestions.map((s) => h("button", {
    type: "button", class: `chip-btn small-chip ${has(s) ? "on" : ""}`,
    onclick: () => {
      if (has(s)) return;
      const v = get();
      if (mode === "table") {
        const first = columns[0].id;
        const rows = Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : [];
        const emptyIdx = rows.findIndex((r) => !String((r || {})[first] || "").trim());
        if (emptyIdx >= 0) rows[emptyIdx][first] = s;
        else rows.push(Object.fromEntries(columns.map((c) => [c.id, c.id === first ? s : ""])));
        set(rows);
      } else {
        const cur = typeof v === "string" ? v.trim() : "";
        set(cur ? `${cur}${mode === "textarea" ? "\n" : "; "}${s}` : s);
      }
    },
  }, `${has(s) ? "✓" : "+"} ${s}`)));
}

/** Fotoplek met grote cameraknop, thumbnail, bijschrift en verwijderknop. */
export function photoWidget(field, ctx, { label, tip } = {}) {
  const wrap = h("div", { class: "photo-slot" });

  function render() {
    wrap.innerHTML = "";
    const v = ctx.task.values[field.id];
    const has = v && v.file;
    wrap.classList.toggle("done", !!has);
    const input = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
    const galleryInput = h("input", { type: "file", accept: "image/*", hidden: true });
    const onPick = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      btn.disabled = true;
      btn.textContent = "Uploaden…";
      try {
        const small = await ctx.api.shrinkImage(file);
        const fd = new FormData();
        fd.append("file", small, "foto.jpg");
        fd.append("caption", (v && v.caption) || "");
        const value = await ctx.api.postForm(`./api/task/${ctx.taskId}/photo/${field.id}`, fd);
        ctx.task.values[field.id] = value;
        ctx.onChange();
        toast("Foto opgeslagen ✓");
      } catch (err) {
        toast(`Upload mislukt: ${err.message}`, 5000);
      }
      render();
    };
    input.addEventListener("change", onPick);
    galleryInput.addEventListener("change", onPick);

    const btn = h("button", { class: "btn btn-camera", type: "button", onclick: () => input.click() },
      has ? "📷 Opnieuw" : "📷 Foto maken");
    const head = h("div", { class: "photo-head" },
      h("div", { class: "photo-title" }, h("span", { class: "check" }, has ? "✓" : "○"), label || field.label),
      tip ? h("div", { class: "muted small" }, tip) : null);
    const actions = h("div", { class: "row gap" }, btn,
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => galleryInput.click() }, "🖼️ Galerij"),
      has ? h("button", {
        class: "btn btn-ghost danger", type: "button",
        onclick: async () => {
          const { ok } = await confirmTwoStep({ titel: "Foto verwijderen", wat: `Je verwijdert de foto "${label || field.label}". De toelichting blijft staan.`, knop: "Definitief verwijderen", stap2: "De foto wordt van de server verwijderd." });
          if (!ok) return;
          await ctx.api.del(`./api/task/${ctx.taskId}/photo/${field.id}`);
          ctx.task.values[field.id] = null;
          ctx.onChange();
          render();
        },
      }, "🗑") : null);
    wrap.append(head, input, galleryInput);
    if (has) {
      wrap.append(h("img", { class: "thumb", src: fileUrl(v.file), alt: field.label, loading: "lazy" }));
      const cap = h("input", {
        type: "text", class: "input", value: v.caption || "",
        placeholder: field.placeholder || "Bijschrift: wat is te zien + waarom relevant",
      });
      cap.addEventListener("input", () => {
        ctx.save({ values: { [field.id]: { ...ctx.task.values[field.id], caption: cap.value } } });
      });
      wrap.append(h("label", { class: "small muted" }, "Bijschrift"), cap);
      const sug = ctx.task.ai && ctx.task.ai.bijschriften && ctx.task.ai.bijschriften[field.id];
      if (sug && sug !== v.caption) {
        wrap.append(h("div", { class: "ai-sug" },
          h("div", { class: "small ai-sug-head" }, "✨ Voorstel bijschrift"),
          h("div", { class: "ai-sug-text" }, sug),
          h("div", { class: "row gap" },
            h("button", { class: "btn btn-primary small", type: "button", onclick: () => {
              ctx.save({ values: { [field.id]: { ...ctx.task.values[field.id], caption: sug } } }); render();
            } }, "✓ Overnemen"),
            h("button", { class: "btn btn-ghost small", type: "button", onclick: () => {
              delete ctx.task.ai.bijschriften[field.id]; render();
            } }, "× Negeren"))));
      }
    }
    const toel = autosize(h("textarea", {
      class: "input", rows: 1,
      placeholder: "Bijv. oude groepenkast vóór demontage; oude groen/rood-draden zonder aarde",
    }));
    toel.value = (v && v.toelichting) || "";
    toel.addEventListener("input", () => {
      const cur = ctx.task.values[field.id];
      ctx.save({ values: { [field.id]: { ...(cur && typeof cur === "object" ? cur : { file: null }), toelichting: toel.value } } });
    });
    wrap.append(h("label", { class: "small muted" }, "Toelichting foto (wat/hoe/waarom) – optioneel"), toel);
    wrap.append(actions);
  }
  render();
  return wrap;
}

/** Handtekeningveld: toont opgeslagen handtekening of een tekenvlak. */
export function signatureWidget(field, ctx, label) {
  const hint = field.id.endsWith("_student")
    ? "Zet hieronder met je vinger je eigen handtekening."
    : "Laat de begeleider hieronder met de vinger tekenen.";
  const wrap = h("div", { class: "sig-slot" });

  function render(editing = false) {
    wrap.innerHTML = "";
    const v = ctx.task.values[field.id];
    wrap.append(h("div", { class: "photo-title" }, h("span", { class: "check" }, v && v.file ? "✓" : "○"), label || field.label));
    if (v && v.file && !editing) {
      wrap.append(
        h("img", { class: "sig-img", src: fileUrl(v.file, v.ts), alt: "Handtekening" }),
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => render(true) }, "✍️ Opnieuw tekenen"),
      );
      return;
    }
    const canvas = h("canvas", { class: "sig-canvas" });
    const pad = createSignaturePad(canvas);
    wrap.append(
      h("div", { class: "muted small" }, hint),
      canvas,
      h("div", { class: "row gap" },
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => pad.clear() }, "🧹 Wissen"),
        h("button", {
          class: "btn btn-primary", type: "button",
          onclick: async () => {
            if (pad.isEmpty()) { toast("Nog geen handtekening gezet"); return; }
            try {
              const value = await ctx.api.postJSON(`./api/task/${ctx.taskId}/signature/${field.id}`, { data_url: pad.toDataURL() });
              ctx.task.values[field.id] = value;
              ctx.onChange();
              toast("Handtekening opgeslagen ✓");
              render(false);
            } catch (err) {
              toast(`Opslaan mislukt: ${err.message}`, 5000);
            }
          },
        }, "Handtekening opslaan")),
    );
  }
  render(false);
  return wrap;
}
