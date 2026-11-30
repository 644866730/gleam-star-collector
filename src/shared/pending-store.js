/**
 * Lightweight IndexedDB store for pending image transfers when the workspace
 * tab is not yet open or waiting for login. Entries auto-expire after 15 min.
 */

const DB_NAME = "gleam_star_collector_db";
const DB_VERSION = 1;
const STORE_NAME = "pending_transfers";
const TTL_MS = 15 * 60 * 1000;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "transferId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
  });
}

export async function savePendingTransfer(record) {
  const db = await openDb();
  const payload = {
    ...record,
    createdAt: Date.now(),
    expiresAt: Date.now() + TTL_MS,
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(payload);
    tx.oncomplete = () => {
      db.close();
      resolve(payload);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error("Failed to save pending transfer"));
    };
  });
}

export async function getPendingTransfer(transferId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(transferId);
    req.onsuccess = () => {
      db.close();
      const value = req.result || null;
      if (value && value.expiresAt && value.expiresAt < Date.now()) {
        deletePendingTransfer(transferId).catch(() => {});
        resolve(null);
        return;
      }
      resolve(value);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error("Failed to read pending transfer"));
    };
  });
}

export async function listPendingTransfers() {
  const db = await openDb();
  const now = Date.now();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const all = Array.isArray(req.result) ? req.result : [];
      const active = [];
      for (const item of all) {
        if (item.expiresAt && item.expiresAt < now) {
          store.delete(item.transferId);
        } else {
          active.push({
            transferId: item.transferId,
            targetKind: item.targetKind,
            slot: item.slot,
            count: Array.isArray(item.files) ? item.files.length : 0,
            sourceTitle: item.sourceTitle || "",
            sourceSite: item.sourceSite || "",
            workspaceOrigin: item.workspaceOrigin || "",
            createdAt: item.createdAt || now,
          });
        }
      }
      tx.oncomplete = () => {
        db.close();
        resolve(active.sort((a, b) => b.createdAt - a.createdAt));
      };
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error("Failed to list pending transfers"));
    };
  });
}

export async function deletePendingTransfer(transferId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(transferId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error("Failed to delete pending transfer"));
    };
  });
}
