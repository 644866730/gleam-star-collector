const DB_NAME = "gleam_star_collector_db";
const PAYLOAD = "pending_transfers";
const SUMMARY = "pending_summaries";
const TTL = 15 * 60 * 1000;

function summary({ files, ...meta }) {
  const { transferId, attemptId, targetKind, slot, workspaceOrigin, account, targetTabId, documentId, sourceTitle, sourceSite, createdAt, expiresAt, phase } = meta;
  return { transferId, attemptId, targetKind, slot, workspaceOrigin, account, targetTabId, documentId, sourceTitle, sourceSite,
    createdAt, expiresAt, phase, count: files.length };
}

async function transaction(stores, mode, run) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PAYLOAD)) db.createObjectStore(PAYLOAD, { keyPath: "transferId" });
      const summaries = db.createObjectStore(SUMMARY, { keyPath: "transferId" });
      // Index existing 0.2.0 batches once inside the version-change transaction.
      const cursor = req.transaction.objectStore(PAYLOAD).openCursor();
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        summaries.put(summary(cursor.result.value));
        cursor.result.continue();
      };
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const result = run(tx);
      tx.oncomplete = () => resolve(result?.());
      tx.onabort = tx.onerror = () => reject(tx.error || new Error("无法保存待导入素材。"));
    });
  } finally { db.close(); }
}

export function savePendingTransfer(record, { payloadChanged = true } = {}) {
  const createdAt = record.createdAt || Date.now();
  const entry = { ...record, createdAt, expiresAt: record.expiresAt || createdAt + TTL };
  return transaction([PAYLOAD, SUMMARY], "readwrite", tx => {
    if (payloadChanged) tx.objectStore(PAYLOAD).put(entry);
    tx.objectStore(SUMMARY).put(summary(entry));
  });
}

export function getPendingTransfer(id) {
  return transaction([PAYLOAD, SUMMARY], "readonly", tx => {
    const payload = tx.objectStore(PAYLOAD).get(id);
    const meta = tx.objectStore(SUMMARY).get(id);
    return () => payload.result && meta.result?.expiresAt > Date.now() ? { ...payload.result, ...meta.result } : null;
  });
}

export function listPendingTransfers() {
  return transaction([SUMMARY, PAYLOAD], "readwrite", tx => {
    const summaries = tx.objectStore(SUMMARY);
    const req = summaries.getAll();
    const active = [];
    req.onsuccess = () => {
      for (const meta of req.result) {
        if (meta.expiresAt > Date.now()) active.push(meta);
        else {
          summaries.delete(meta.transferId);
          tx.objectStore(PAYLOAD).delete(meta.transferId);
        }
      }
    };
    return () => active.sort((a, b) => b.createdAt - a.createdAt);
  });
}

export function deletePendingTransfer(id) {
  return transaction([PAYLOAD, SUMMARY], "readwrite", tx => {
    tx.objectStore(PAYLOAD).delete(id);
    tx.objectStore(SUMMARY).delete(id);
  });
}
