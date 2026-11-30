// Lazy-load van de lokaal gebundelde libraries (vendor/, uit de Service Worker-cache; geen CDN).
const LIBS = {
  docx: ["./vendor/docx.iife.js"],
  PDFLib: ["./vendor/pdf-lib.min.js"],
  fontkit: ["./vendor/fontkit.umd.min.js"],
  JSZip: ["./vendor/jszip.min.js"],
  jsQR: ["./vendor/jsQR.js"],
  qrcode: ["./vendor/qrcode.js"], // qrcode-generator (QR-codes maken)
};
const loading = {};

function addScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Library niet geladen: ${src}`));
    document.head.append(s);
  });
}

export function lib(name) {
  if (window[name]) return Promise.resolve(window[name]);
  loading[name] ??= (async () => {
    for (const src of LIBS[name]) await addScript(src);
    if (!window[name]) throw new Error(`Library ${name} ontbreekt na laden`);
    return window[name];
  })().catch((err) => { delete loading[name]; throw err; });
  return loading[name];
}

const assetCache = {};
export function asset(path) {
  assetCache[path] ??= fetch(path).then((r) => {
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.arrayBuffer();
  }).catch((err) => { delete assetCache[path]; throw err; });
  return assetCache[path];
}
