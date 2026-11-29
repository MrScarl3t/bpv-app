// IndexedDB-opslag op het apparaat. Stores:
//   kv        – "profile", "boekjes", "actief", "eigen_boekjes" (zie store.js; v1.3.1: "progress", wordt gemigreerd),
//               "config" (Git-updater), "installed_sha"
//   files     – relatief pad ("photos/O1/x.jpg", "photos/<boekje_id>/O1/x.jpg", "signatures/…") → Blob
//   snapshots – herstelpunten: { name, ts, boekjes?, zip? }
// Gedeeld met sw.js (die leest "files" om ./files/... te serveren): naam/versie hier en daar gelijk houden.
export const DB_NAME = "bpv-elektro";
const DB_VERSION = 1;

let dbPromise = null;

export function openDB() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ["kv", "files"]) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      if (!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots", { keyPath: "name" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Database geblokkeerd: sluit andere tabbladen van de app"));
  });
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Opslaan op apparaat mislukt"));
    tx.onabort = () => reject(tx.error || new Error("Opslaan op apparaat afgebroken (opslag vol?)"));
  });
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function get(store, key) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).get(key));
}

export async function getAll(store) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAll());
}

export async function keys(store) {
  const db = await openDB();
  return wrap(db.transaction(store).objectStore(store).getAllKeys());
}

export async function put(store, key, value) {
  const db = await openDB();
  const tx = db.transaction(store, "readwrite");
  if (key === undefined) tx.objectStore(store).put(value); else tx.objectStore(store).put(value, key);
  return done(tx);
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, "readwrite");
  tx.objectStore(store).delete(key);
  return done(tx);
}

/** Eén atomaire transactie over meerdere stores: fn(objectStores) mag alleen synchroon requests plaatsen. */
export async function atomic(stores, fn) {
  const db = await openDB();
  const tx = db.transaction(stores, "readwrite");
  fn(Object.fromEntries(stores.map((s) => [s, tx.objectStore(s)])));
  return done(tx);
}

/** Vraag de browser de opslag niet automatisch op te ruimen (vooral iOS). */
export async function persist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (_) { /* niet ondersteund */ }
  return false;
}
