const DB_NAME = 'kotohub_sqlite_vault_v1';
const STORE_NAME = 'snapshots';
const SNAPSHOT_KEY = 'main';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSavedSqliteBytes(): Promise<Uint8Array | undefined> {
  try {
    const idb = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val instanceof Uint8Array ? val : val ? new Uint8Array(val) : undefined);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

export async function saveSqliteBytes(bytes: Uint8Array): Promise<void> {
  try {
    const idb = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(bytes, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota errors in restricted private browsing modes
  }
}

export async function loadDiskSqliteBytes(): Promise<Uint8Array | undefined> {
  try {
    const res = await fetch('/api/db', { cache: 'no-store' });
    if (res.status === 204 || !res.ok) return undefined;
    const buf = await res.arrayBuffer();
    return buf.byteLength >= 100 ? new Uint8Array(buf) : undefined;
  } catch {
    return undefined;
  }
}

export async function saveDiskSqliteBytes(bytes: Uint8Array): Promise<boolean> {
  try {
    const res = await fetch('/api/db', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes as unknown as BodyInit,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function triggerFileDownload(filename: string, data: BlobPart, mimeType: string): void {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
