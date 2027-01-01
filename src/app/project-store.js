// IndexedDB persistence for the project library. Chart JSON lives in
// `projects`; binary assets live separately in `media`; named snapshots live
// in `versions`.

const DB_NAME = 'better-phigros-editor';
const DB_VERSION = 1;

let dbPromise = null;

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function openDatabase() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB，无法保存项目库'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) {
        const store = db.createObjectStore('projects', { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('versions')) {
        const store = db.createObjectStore('versions', { keyPath: 'id' });
        store.createIndex('projectId', 'projectId');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法打开项目库'));
  });
  return dbPromise;
}

export async function listProjects() {
  const db = await openDatabase();
  const tx = db.transaction('projects', 'readonly');
  const records = await requestToPromise(tx.objectStore('projects').getAll());
  return records.sort((left, right) => Number(right.updatedAt ?? 0) - Number(left.updatedAt ?? 0));
}

export async function getProject(id) {
  const db = await openDatabase();
  return requestToPromise(db.transaction('projects', 'readonly').objectStore('projects').get(id));
}

export async function putProject(record) {
  const db = await openDatabase();
  const tx = db.transaction('projects', 'readwrite');
  tx.objectStore('projects').put(record);
  await transactionDone(tx);
  return record;
}

export async function deleteProject(id) {
  const db = await openDatabase();
  const tx = db.transaction(['projects', 'media', 'versions'], 'readwrite');
  tx.objectStore('projects').delete(id);
  tx.objectStore('media').delete(id);
  const versions = await requestToPromise(tx.objectStore('versions').index('projectId').getAll(id));
  for (const version of versions) tx.objectStore('versions').delete(version.id);
  await transactionDone(tx);
}

export async function getMedia(id) {
  const db = await openDatabase();
  return requestToPromise(db.transaction('media', 'readonly').objectStore('media').get(id));
}

export async function putMedia(record) {
  const db = await openDatabase();
  const tx = db.transaction('media', 'readwrite');
  tx.objectStore('media').put(record);
  await transactionDone(tx);
  return record;
}

export async function listVersions(projectId) {
  const db = await openDatabase();
  const records = await requestToPromise(
    db.transaction('versions', 'readonly').objectStore('versions').index('projectId').getAll(projectId),
  );
  return records.sort((left, right) => Number(right.createdAt ?? 0) - Number(left.createdAt ?? 0));
}

export async function putVersion(record) {
  const db = await openDatabase();
  const tx = db.transaction('versions', 'readwrite');
  tx.objectStore('versions').put(record);
  await transactionDone(tx);
  return record;
}

export async function deleteVersion(id) {
  const db = await openDatabase();
  const tx = db.transaction('versions', 'readwrite');
  tx.objectStore('versions').delete(id);
  await transactionDone(tx);
}
