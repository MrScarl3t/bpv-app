// Tab 2 – Verslag invullen: alle secties X.1–X.8 met invoervelden, tabellen en live preview.
import { h, autosize, toast } from "./dom.js";
import { renderPreview, fieldValue } from "./render.js";
import { photoWidget, signatureWidget, chips } from "./widgets.js";
import { resetButton, blockResetButton, fillBasis } from "./reset.js";
import { isEmptyValue } from "./dom.js";
import { isFilled, vragenProgress } from "./progress.js";

function textInput(field, ctx) {
  const v = fieldValue(field, ctx.task.values) ?? "";
  const set = (val) => ctx.save({ values: { [field.id]: val } });
  switch (field.type) {
    case "textarea": {
      const ta = autosize(h("textarea", { class: "input", rows: 3, placeholder: field.placeholder || "" }));
      ta.value = v;
      ta.addEventListener("input", () => set(ta.value));
      return ta;
    }
    case "date": {
      const inp = h("input", { type: "date", class: "input", value: v });
      inp.addEventListener("change", () => set(inp.value));
      return inp;
    }
    case "number": {
      const inp = h("input", { type: "number", inputmode: "decimal", class: "input", value: v, placeholder: field.placeholder || "" });
      inp.addEventListener("input", () => set(inp.value));
      return inp;
    }
    case "select": {
      const sel = h("select", { class: "input" }, h("option", { value: "" }, "— kies —"),
        ...(field.options || []).map((o) => h("option", { value: o, selected: o === v }, o)));
      sel.addEventListener("change", () => set(sel.value));
      return sel;
    }
    default: {
      const inp = h("input", { type: "text", class: "input", value: v, placeholder: field.placeholder || "" });
      inp.addEventListener("input", () => set(inp.value));
      return inp;
    }
  }
}

function checkboxList(field, ctx) {
  const chosen = new Set(fieldValue(field, ctx.task.values) || []);
  const box = h("div", { class: "checks" });
  for (const opt of field.options || []) {
    const cb = h("input", { type: "checkbox", checked: chosen.has(opt) });
    cb.addEventListener("change", () => {
      cb.checked ? chosen.add(opt) : chosen.delete(opt);
      ctx.save({ values: { [field.id]: (field.options || []).filter((o) => chosen.has(o)) } });
    });
    box.append(h("label", { class: "check-item" }, cb, h("span", {}, opt)));
  }
  return box;
}

function tableEditor(field, ctx) {
  const cols = field.columns || [];
  const start = fieldValue(field, ctx.task.values);
  let rows = JSON.parse(JSON.stringify(Array.isArray(start) && start.length ? start : [{}]));
  const wrap = h("div", { class: "tbl" });
  const commit = () => ctx.save({ values: { [field.id]: rows } });

  function render() {
    wrap.innerHTML = "";
    rows.forEach((row, ri) => {
      const card = h("div", { class: "tbl-row" });
      cols.forEach((c) => {
        let input;
        if (c.type === "select") {
          input = h("select", { class: "input" }, h("option", { value: "" }, "—"),
            ...(c.options || []).map((o) => h("option", { value: o, selected: row[c.id] === o }, o)));
          input.addEventListener("change", () => { row[c.id] = input.value; commit(); });
        } else {
          input = h("input", { type: "text", class: "input", value: row[c.id] || "", placeholder: c.placeholder || "" });
          input.addEventListener("input", () => { row[c.id] = input.value; commit(); });
        }
        card.append(h("label", { class: "tbl-cell" }, h("span", { class: "small muted" }, c.label), input));
      });
      card.append(h("button", {
        class: "btn btn-ghost danger small", type: "button",
        onclick: () => { rows.splice(ri, 1); if (!rows.length) rows.push({}); commit(); render(); },
      }, "× rij verwijderen"));
      wrap.append(card);
    });
    wrap.append(h("button", {
      class: "btn btn-ghost", type: "button", onclick: () => { rows.push({}); commit(); render(); },
    }, "+ rij toevoegen"));
  }
  render();
  return wrap;
}

function suggestionText(field, s) {
  if (field.type === "table") {
    const cols = field.columns || [];
    return s.map((r) => cols.map((c) => r[c.id] || "–").join(" | ")).join("\n");
  }
  if (Array.isArray(s)) return s.join(", ");
  return String(s);
}

function fieldEditor(field, ctx) {
  if (field.type === "photo") return photoWidget(field, ctx);
  if (field.type === "signature") return signatureWidget(field, ctx);
  const wrap = h("div", { class: `field field-${field.type}` });
  const render = () => {
    wrap.innerHTML = "";
    const body = field.type === "table" ? tableEditor(field, ctx)
      : field.type === "checkbox_list" ? checkboxList(field, ctx)
        : textInput(field, ctx);
    const isSet = () => !isEmptyValue(ctx.task.values[field.id]);
    wrap.append(h("div", { class: "field-head" },
      h("label", { class: "field-label" }, field.label, field.required ? h("span", { class: "req" }, " *") : null),
      resetButton(ctx, { naam: field.label, values: [field.id], isSet, after: render })));
    const sug = ctx.task.ai && ctx.task.ai.suggesties && ctx.task.ai.suggesties[field.id];
    const cur = ctx.task.values[field.id];
    if (sug !== undefined && JSON.stringify(sug) !== JSON.stringify(cur)) {
      const txt = suggestionText(field, sug);
      wrap.append(h("div", { class: "ai-sug" },
        h("div", { class: "small ai-sug-head" }, "✨ AI-voorstel"),
        h("div", { class: "ai-sug-text", html: escHtml(txt).replace(/\[aanvullen[^\]]*\]/g, (m) => `<mark>${m}</mark>`).replace(/\n/g, "<br>") }),
        h("div", { class: "row gap" },
          h("button", { class: "btn btn-primary small", type: "button",
            onclick: () => { ctx.save({ values: { [field.id]: sug } }); render(); } }, "✓ Overnemen"),
          h("button", { class: "btn btn-ghost small", type: "button",
            onclick: () => { delete ctx.task.ai.suggesties[field.id]; render(); } }, "× Negeren"))));
    }
    wrap.append(body);
    const chipRow = chips(field.suggestions, {
      mode: field.type === "table" ? "table" : field.type === "textarea" ? "textarea" : "text",
      columns: field.columns,
      get: () => ctx.task.values[field.id] ?? (field.type === "table" ? field.default_value : ""),
      set: (v) => { ctx.save({ values: { [field.id]: v } }); render(); },
    });
    if (chipRow) wrap.append(chipRow);
  };
  render();
  return wrap;
}

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch (_) { /* val terug */ }
  const ta = h("textarea", { style: "position:fixed;top:0;left:0;opacity:0" });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
  ta.remove();
  return ok;
}

function showTextModal(text) {
  const ta = h("textarea", { class: "input", rows: 12, readonly: true });
  ta.value = text;
  const back = h("div", { class: "modal-backdrop", onclick: (e) => { if (e.target === back) back.remove(); } },
    h("div", { class: "modal" }, h("h2", {}, "🤖 Tekst-prompt"),
      h("p", { class: "small muted" }, "Kopiëren lukte niet automatisch. Houd de tekst ingedrukt → Alles selecteren → Kopiëren."),
      ta, h("button", { class: "btn btn-primary block", type: "button", onclick: () => back.remove() }, "Sluiten")));
  document.body.append(back);
  ta.focus();
  ta.select();
}

function geminiPanel(container, ctx) {
  const id = ctx.taskId;
  const vp = vragenProgress(ctx.schemaTask, ctx.task);
  const card = h("div", { class: "card ai-card" }, h("h3", {}, "🤖 Afmaken met Gemini (gratis)"));
  if (vp.missing.length) {
    card.append(h("p", { class: "small" }, `Tip: nog ${vp.missing.length} klusvraag/-vragen met ✱ open – hoe meer je invult, hoe beter het verslag.`),
      h("a", { class: "small", href: `#/task/${id}/werkvloer` }, "→ Naar de klusvragen"));
  }
  card.append(h("p", { class: "small muted" },
    "Stap 1: exporteer het pakket en stuur het naar Gemini met: \"Voer de master-prompt uit dit document uit.\" Stap 2: plak het antwoord hieronder."));
  const pdfBtn = h("button", { class: "btn btn-primary block", type: "button" }, "📄 Exporteer Gemini-pakket (.pdf)");
  pdfBtn.addEventListener("click", async () => {
    await ctx.flush();
    await ctx.api.downloadBlob(`./api/export/task/${id}/gemini-pdf`, `${id}_Voor_Gemini.pdf`, { share: true });
  });
  const txtBtn = h("button", { class: "btn btn-secondary block", type: "button" }, "📋 Kopieer tekst-prompt");
  txtBtn.addEventListener("click", async () => {
    await ctx.flush();
    try {
      const text = await ctx.api.getText(`./api/export/task/${id}/gemini-prompt`);
      if (await copyText(text)) toast("Prompt gekopieerd ✓ – plak in Gemini en voeg de foto's los toe");
      else showTextModal(text);
    } catch (err) { toast(`Mislukt: ${err.message}`, 5000); }
  });
  const ta = h("textarea", { class: "input", rows: 6, placeholder: "Plak hier het hele antwoord van Gemini (mag inclusief uitleg; het json-blok wordt er automatisch uitgehaald)." });
  const imp = h("button", { class: "btn btn-primary block", type: "button" }, "📥 Voorstellen inladen");
  imp.addEventListener("click", async () => {
    if (!ta.value.trim()) { toast("Plak eerst het antwoord van Gemini"); return; }
    imp.disabled = true;
    imp.textContent = "Inladen…";
    try {
      const r = await ctx.api.postJSON(`./api/task/${id}/ai/import-json`, { text: ta.value });
      ctx.task.ai = r.ai;
      if (r.ai_check) ctx.task.ai_check = r.ai_check;
      const n = Object.keys(r.ai.suggesties).length + Object.keys(r.ai.bijschriften || {}).length;
      toast(`${n} voorstellen ingeladen ✓ – controleer en neem over`);
      renderVerslag(container, ctx);
    } catch (err) {
      toast(err.message, 7000);
      imp.disabled = false;
      imp.textContent = "📥 Voorstellen inladen";
    }
  });
  card.append(pdfBtn, txtBtn,
    h("details", { class: "paste", open: true }, h("summary", {}, "📥 Stap 2: Plak Gemini-antwoord (JSON)"), ta, imp));
  return card;
}

function claudePanel(container, ctx) {
  const card = h("div", { class: "card" }, h("h3", {}, "✨ AI via Anthropic-sleutel"));
  const vp = vragenProgress(ctx.schemaTask, ctx.task);
  const busy = (btn, text) => { btn.disabled = true; btn.textContent = text; };
  if (vp.missing.length) {
    card.append(h("p", { class: "small muted" }, `Eerst nog ${vp.missing.length} verplichte klusvraag/-vragen beantwoorden.`));
  } else {
    const gen = h("button", { class: "btn btn-secondary block", type: "button" }, "✨ Verslag-concept maken (API)");
    gen.addEventListener("click", async () => {
      busy(gen, "AI schrijft… (± 1 minuut)");
      try {
        await ctx.flush();
        ctx.task.ai = await ctx.api.postJSON(`./api/task/${ctx.taskId}/ai/generate`, {});
        toast(`${Object.keys(ctx.task.ai.suggesties).length} voorstellen klaar ✓`);
      } catch (err) { toast(err.message, 7000); }
      renderVerslag(container, ctx);
    });
    card.append(gen);
  }
  const chk = h("button", { class: "btn btn-ghost block", type: "button" }, "🔍 AI-check tegen beoordelingscriteria (API)");
  chk.addEventListener("click", async () => {
    busy(chk, "AI controleert…");
    try {
      await ctx.flush();
      ctx.task.ai_check = await ctx.api.postJSON(`./api/task/${ctx.taskId}/ai/check`, {});
    } catch (err) { toast(err.message, 7000); }
    renderVerslag(container, ctx);
  });
  card.append(chk);
  return card;
}

function resultsPanel(container, ctx) {
  const st = ctx.schemaTask;
  const ai = ctx.task.ai;
  const c = ctx.task.ai_check;
  if (!(ai && ai.suggesties) && !(c && c.criteria)) return null;
  const card = h("div", { class: "card ai-card" }, h("h3", {}, "📋 AI-voorstellen"));
  if (ai && ai.suggesties) {
    const open = Object.entries(ai.suggesties).filter(([fid, s]) => JSON.stringify(ctx.task.values[fid]) !== JSON.stringify(s));
    card.append(h("p", { class: "small" }, `${ai.bron || "AI"} · ${String(ai.tijd || "").replace("T", " ")} · ${open.length} voorstel(len) open`));
    if (ai.genegeerd && ai.genegeerd.length) {
      card.append(h("p", { class: "small muted" }, `Genegeerd (onbekend of vaste tekst): ${ai.genegeerd.join(", ")}`));
    }
    if (open.length) {
      card.append(h("button", {
        class: "btn btn-primary block", type: "button",
        onclick: () => {
          const values = {};
          for (const [fid, s] of open) {
            const cur = ctx.task.values[fid];
            const empty = cur === undefined || cur === null || cur === "" || (Array.isArray(cur) && !cur.length);
            const field = st.secties.flatMap((x) => x.velden).find((f) => f.id === fid);
            const isDefaultTable = field && field.type === "table" && JSON.stringify(cur ?? field.default_value) === JSON.stringify(field.default_value);
            if (empty || isDefaultTable) values[fid] = s;
          }
          ctx.save({ values });
          toast(`${Object.keys(values).length} velden ingevuld – controleer ze!`);
          renderVerslag(container, ctx);
        },
      }, "✓ Alle voorstellen overnemen in lege velden"));
    }
    if (ai.ontbrekend && ai.ontbrekend.length) {
      card.append(h("div", { class: "small" }, h("strong", {}, "Nog aanleveren:"),
        h("ul", { class: "missing" }, ai.ontbrekend.map((x) => h("li", {}, x)))));
    }
  }
  if (c && c.criteria) {
    const icon = { voldoende: "✅", matig: "🟡", ontbreekt: "❌" };
    card.append(h("div", { class: "ai-check" },
      h("div", { class: "small muted" }, `Criteria-check · ${String(c.tijd || "").replace("T", " ")}`),
      h("ul", { class: "crit" }, c.criteria.map((k) => h("li", {},
        h("span", {}, `${icon[k.status] || "•"} `), h("strong", {}, k.criterium),
        h("div", { class: "small muted" }, k.toelichting)))),
      c.verbeterpunten && c.verbeterpunten.length ? h("div", { class: "small" }, h("strong", {}, "Verbeterpunten:"),
        h("ul", {}, c.verbeterpunten.map((p) => h("li", {}, p)))) : null,
      c.eindoordeel ? h("p", { class: "small" }, h("strong", {}, "Oordeel: "), c.eindoordeel) : null));
  }
  return card;
}

export function renderVerslag(container, ctx) {
  container.innerHTML = "";
  ctx.listeners.length = 0;
  ctx.openSecs ??= new Set([`${ctx.schemaTask.nr}.1`]);
  const allFields = ctx.schemaTask.secties.flatMap((s) => s.velden);
  container.append(h("button", {
    class: "btn btn-secondary block", type: "button",
    onclick: () => { if (fillBasis(ctx, allFields)) renderVerslag(container, ctx); },
  }, "⚡ Vul renovatie-basis in (alle lege velden)"));
  container.append(geminiPanel(container, ctx));
  if (ctx.ai && ctx.ai.beschikbaar) container.append(claudePanel(container, ctx));
  const res = resultsPanel(container, ctx);
  if (res) container.append(res);
  for (const sec of ctx.schemaTask.secties) {
    const counter = h("span", { class: "sec-count" });
    const updateCount = () => {
      const req = sec.velden.filter((f) => f.required);
      const done = req.filter((f) => isFilled(f, ctx.task.values)).length;
      counter.textContent = req.length ? `${done}/${req.length}` : "";
      counter.classList.toggle("ok", done === req.length);
    };
    updateCount();
    const preview = h("div", { class: "preview", hidden: true });
    const body = h("div", { class: "sec-body" });
    for (const f of sec.velden) body.append(fieldEditor(f, ctx));
    const pvBtn = h("button", {
      class: "btn btn-ghost small", type: "button",
      onclick: () => {
        preview.hidden = !preview.hidden;
        pvBtn.textContent = preview.hidden ? "👁 Voorbeeld" : "✏️ Invullen";
        body.hidden = !preview.hidden;
        if (!preview.hidden) preview.innerHTML = renderPreview(sec, ctx.task.values);
      },
    }, "👁 Voorbeeld");
    const det = h("details", { class: "card section", open: ctx.openSecs.has(sec.nr) },
      h("summary", {}, h("span", { class: "sec-title" }, `${sec.nr} ${sec.titel}`), counter),
      h("div", { class: "row end gap" },
        h("button", { class: "btn btn-ghost small", type: "button",
          onclick: () => { if (fillBasis(ctx, sec.velden)) renderVerslag(container, ctx); } }, "⚡ Vul renovatie-basis in"),
        blockResetButton(ctx, {
          naam: `${sec.nr} ${sec.titel}`,
          values: sec.velden.filter((f) => !["photo", "signature"].includes(f.type)).map((f) => f.id),
          after: () => renderVerslag(container, ctx),
        }),
        pvBtn),
      body, preview);
    det.addEventListener("toggle", () => { det.open ? ctx.openSecs.add(sec.nr) : ctx.openSecs.delete(sec.nr); });
    ctx.listeners.push(() => {
      updateCount();
      if (!preview.hidden) preview.innerHTML = renderPreview(sec, ctx.task.values);
    });
    container.append(det);
  }
}
