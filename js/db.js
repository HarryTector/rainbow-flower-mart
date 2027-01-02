// Offline-first IndexedDB storage for Rainbow Flower Mart
const DB_NAME = 'RainbowFlowerMartDB';
const DB_VERSION = 2;
const STORES = ['parties', 'entries', 'flowers', 'users', 'sync_queue', 'settings'];

let dbInstance = null;

function openDB() {
  if (dbInstance) return Promise.resolve(dbInstance);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      STORES.forEach((store) => {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, { keyPath: 'id' });
        }
      });
    };
    req.onsuccess = () => {
      dbInstance = req.result;
      dbInstance.onversionchange = () => {
        dbInstance.close();
        dbInstance = null;
      };
      resolve(dbInstance);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database blocked by another tab'));
  });
}

export async function getAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function putItem(storeName, item, queueSync = true) {
  const db = await openDB();
  const record = {
    ...item,
    updated_at: item.updated_at || new Date().toISOString()
  };

  await new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (queueSync && ['parties', 'entries', 'flowers', 'users'].includes(storeName)) {
    await putItem('sync_queue', {
      id: `${storeName}_${record.id}`,
      table: storeName,
      payload: record,
      created_at: new Date().toISOString()
    }, false);
  }
  return record;
}

export async function softDelete(storeName, item, deletedBy = '') {
  const now = new Date().toISOString();
  const history = Array.isArray(item.history) ? [...item.history] : [];
  if (storeName === 'entries') {
    history.push({ action: 'deleted', by: deletedBy || 'User', at: now });
  }
  return putItem(storeName, {
    ...item,
    deleted: true,
    deleted_by: deletedBy || 'User',
    deleted_at: now,
    history,
    updated_at: now
  }, true);
}

export async function clearStore(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getSetting(key, defaultValue = '') {
  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const tx = db.transaction('settings', 'readonly');
      const req = tx.objectStore('settings').get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : defaultValue);
      req.onerror = () => resolve(defaultValue);
    });
  } catch {
    return defaultValue;
  }
}

export async function setSetting(key, value) {
  return putItem('settings', { id: key, value }, false);
}

export function generateId(prefix = 'rfm') {
  return `${prefix}_` + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}
