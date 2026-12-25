const DATABASE_NAME = "alpyt-library";
const DATABASE_VERSION = 1;
const RECORD_STORE = "records";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(RECORD_STORE)) {
        database.createObjectStore(RECORD_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(`Could not open the local library database: ${request.error?.message || "unknown error"}`));
  });
}

export async function getAllRecords() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(RECORD_STORE, "readonly");
    const request = transaction.objectStore(RECORD_STORE).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(`Could not read the local library: ${request.error?.message || "unknown error"}`));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => {
      database.close();
      reject(new Error(`Could not read the local library: ${transaction.error?.message || "unknown error"}`));
    };
  });
}

export async function replaceAllRecords(records) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(RECORD_STORE, "readwrite");
    const store = transaction.objectStore(RECORD_STORE);
    store.clear();
    for (const record of records) store.put(record);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(new Error(`Could not save collection records: ${transaction.error?.message || "unknown error"}`));
    };
    transaction.onabort = () => {
      database.close();
      reject(new Error(`Saving the collection was interrupted: ${transaction.error?.message || "unknown error"}`));
    };
  });
}

