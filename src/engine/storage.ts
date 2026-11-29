/** Autosave: the project in IndexedDB, copies of media files in private storage. */
import type { Project } from '../core/types.ts';

const open = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open('bumva', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('state');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function idb<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('state', mode);
      const request = run(tx.objectStore('state'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const saveProject = (p: Project): Promise<unknown> => idb('readwrite', (s) => s.put(p, 'project'));
export const loadProject = async (): Promise<Project | null> => ((await idb('readonly', (s) => s.get('project'))) as Project | undefined) ?? null;

const mediaDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('media', { create: true });

/** Returns false when the browser won't keep a copy (no space, private window). */
export async function keepFile(id: string, file: Blob): Promise<boolean> {
  try {
    const handle = await (await mediaDir()).getFileHandle(id, { create: true });
    const writable = await handle.createWritable();
    await writable.write(file);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function storedFile(id: string): Promise<File | null> {
  try {
    return await (await (await mediaDir()).getFileHandle(id)).getFile();
  } catch {
    return null;
  }
}

export async function dropFile(id: string): Promise<void> {
  try {
    await (await mediaDir()).removeEntry(id);
  } catch {
    // Nothing stored.
  }
}
