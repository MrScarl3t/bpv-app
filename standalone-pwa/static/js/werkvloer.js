// Tab 1 – Werkvloer: klusvragen, camera per fotoplek en handtekening begeleider.
import { h, autosize, isEmptyValue } from "./dom.js";
import { photoWidget, signatureWidget, chips } from "./widgets.js";
import { vragenProgress } from "./progress.js";
import { resetButton, blockResetButton } from "./reset.js";
import { voorbeeldenCard } from "./voorbeelden.js";

function vraagWidget(q, ctx) {
  const wrap = h("div", { class: "vraag" });
  const set = (val) => ctx.save({ checklist: { [q.id]: val } });

  function render() {
    wrap.innerHTML = "";
    const v = ctx.task.checklist[q.id];
    let input;
    if (q.type === "checkbox_list") {
      const chosen = new Set(Array.isArray(v) ? v : []);
      input = h("div", { class: "checks" }, q.opties.map((o) => {
        const cb = h("input", { type: "checkbox", checked: chosen.has(o) });
        cb.addEventListener("change", () => {
          cb.checked ? chosen.add(o) : chosen.delete(o);
          set(q.opties.filter((x) => chosen.has(x)));
        });
        return h("label", { class: "check-item" }, cb, h("span", {}, o));
      }));
    } else if (q.type === "select") {
      input = h("div", { class: "chips" }, q.opties.map((o) => {
        const b = h("button", { type: "button", class: `chip-btn ${v === o ? "on" : ""}` }, o);
        b.addEventListener("click", () => {
          const nv = ctx.task.checklist[q.id] === o ? "" : o;
          set(nv);
          input.querySelectorAll(".chip-btn").forEach((x) => x.classList.toggle("on", x.textContent === nv));
        });
        return b;
      }));
    } else if (q.type === "textarea") {
      input = autosize(h("textarea", { class: "input", rows: 2, placeholder: q.placeholder }));
      input.value = v || "";
      input.addEventListener("input", () => set(input.value));
    } else {
      input = h("input", {
        class: "input", type: q.type === "date" ? "date" : q.type === "number" ? "number" : "text",
        inputmode: q.type === "number" ? "decimal" : null, value: v || "", placeholder: q.placeholder,
      });
      input.addEventListener(q.type === "date" ? "change" : "input", () => set(input.value));
    }
    wrap.append(
      h("div", { class: "field-head" },
        h("div", { class: "vraag-tekst" }, q.nodig ? h("span", { class: "req" }, "✱ ") : null, q.vraag),
        resetButton(ctx, { naam: q.vraag, checklist: [q.id], isSet: () => !isEmptyValue(ctx.task.checklist[q.id]), after: render })),
      input);
    const chipRow = chips(q.suggestions, {
      mode: q.type === "textarea" ? "textarea" : "text",
      get: () => ctx.task.checklist[q.id] || "",
      set: (val) => { set(val); render(); },
    });
    if (chipRow) wrap.append(chipRow);
  }
  render();
  return wrap;
}

export function renderWerkvloer(container, ctx) {
  container.innerHTML = "";
  ctx.listeners.length = 0;
  const st = ctx.schemaTask;
  const ch = st.checklist;
  const fields = Object.fromEntries(st.secties.flatMap((s) => s.velden).map((f) => [f.id, f]));
  const rerender = () => renderWerkvloer(container, ctx);

  container.append(h("div", { class: "card banner" },
    h("div", { class: "small muted" }, "🎯 Welke klus pakken?"),
    h("div", { class: "banner-text" }, ch.klus_pakken)));

  // Praktijkvoorbeelden: bovenaan, direct boven de klusvragen
  const vbCard = voorbeeldenCard(ctx, { onFilled: rerender });
  if (vbCard) container.append(vbCard);

  // Foto's
  const photos = h("div", { class: "card" }, h("h3", {}, `📷 Foto's (${ch.fotos.length})`));
  for (const foto of ch.fotos) {
    const field = fields[foto.id];
    if (field) photos.append(photoWidget(field, ctx, { label: foto.label, tip: foto.tip }));
  }
  container.append(photos);

  // Klusvragen (datapunten voor het verslag)
  const counter = h("span", { class: "sec-count" });
  const updateCount = () => {
    const p = vragenProgress(st, ctx.task);
    counter.textContent = `${p.filled}/${p.required} nodig`;
    counter.classList.toggle("ok", p.filled === p.required);
  };
  const vragen = h("div", { class: "card" },
    h("div", { class: "row between" }, h("h3", {}, "❓ Vragen over de klus"), counter),
    h("p", { class: "small muted" }, "Kort antwoorden mag; tik op een suggestie om hem toe te voegen. Vragen met ✱ zijn minimaal nodig. Noem echte waarden (meetwaarden, data, typen) – die worden nergens verzonnen."));
  for (const q of ch.vragen) vragen.append(vraagWidget(q, ctx));
  vragen.append(h("div", { class: "row end" },
    blockResetButton(ctx, { naam: "Vragen over de klus", checklist: ch.vragen.map((q) => q.id), after: rerender })));
  ctx.listeners.push(updateCount);
  updateCount();
  container.append(vragen);

  // Begeleider
  const beg = h("div", { class: "card" }, h("h3", {}, "✅ Aftekenen / vragen aan begeleider"));
  for (const p of ch.begeleider_punten) {
    const cb = h("input", { type: "checkbox", checked: !!ctx.task.checklist[p.id] });
    cb.addEventListener("change", () => ctx.save({ checklist: { [p.id]: cb.checked } }));
    beg.append(h("label", { class: "check-item" }, cb, h("span", {}, p.label)));
  }
  beg.append(h("div", { class: "row end" },
    blockResetButton(ctx, { naam: "Aftekenpunten begeleider", checklist: ch.begeleider_punten.map((p) => p.id), after: rerender })));
  const n = st.nr;
  const sigBeg = fields[`o${n}_handtekening_begeleider`];
  const sigStu = fields[`o${n}_handtekening_student`];
  if (sigBeg) beg.append(signatureWidget(sigBeg, ctx, "Handtekening BPV-begeleider"));
  if (sigStu) beg.append(signatureWidget(sigStu, ctx, "Handtekening student"));
  container.append(beg);
}
