// App-shell: platformdetectie (html.platform-*), bovenbalk en onderbalk. Eén bron voor alle schermen.
import { h } from "./dom.js";
import { NEN_HASH } from "./nen.js";

(function detectPlatform() {
  const ua = navigator.userAgent || "";
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  document.documentElement.classList.add(ios ? "platform-ios" : android ? "platform-android" : "platform-desktop");
})();

/** Vaste bovenbalk: terugknop (←) of logo, korte titel, optioneel extra elementen rechts. */
export function topbar(title, { back = null, right = [] } = {}) {
  return h("header", { class: "topbar" },
    back ? h("a", { class: "icon-btn back", href: back, "aria-label": "Terug" }, "←")
      : h("img", { class: "logo", src: "./icons/logo.svg", alt: "", width: 28, height: 28 }),
    h("div", { class: "topbar-title" }, title),
    ...right);
}

// [sleutel, href, icoon, label, toegankelijke naam]
const TABS = [
  ["boekjes", "#/", "📖", "Boekjes", "Boekjes"],
  ["nen", NEN_HASH, "📚", "NEN", "NEN-zoeker"],
  ["instellingen", "#/instellingen", "⚙️", "Instellingen", "Instellingen"],
];

/** Vaste onderbalk met de hoofdtabs; `active` is de sleutel van de huidige tab. */
export function tabbar(active) {
  return h("nav", { class: "tabbar", "aria-label": "Hoofdmenu" }, TABS.map(([key, href, icon, label, name]) =>
    h("a", { class: `tabbar-item${key === active ? " active" : ""}`, href, "aria-label": name, "aria-current": key === active ? "page" : null },
      h("span", { class: "tabbar-icon", "aria-hidden": "true" }, icon),
      h("span", { class: "tabbar-label" }, label))));
}
