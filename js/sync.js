// Google Drive Sync Engine (verifies upload & supports silent background sync)
import { getAll, putItem, clearStore, getSetting, setSetting } from './db.js?v=21';

const DRIVE_FILE_NAME = 'rainbow-flower-mart-data.json';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let cachedToken = null;

export function isDriveSignedIn() {
  return Boolean(cachedToken);
}

function getAccessToken(clientId) {
  return new Promise((resolve, reject) => {
    if (!window.google?.accounts?.oauth2) {
      reject(new Error('Google Sign-In not loaded yet. Check internet and try again.'));
      return;
    }
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error) reject(new Error(resp.error));
        else {
          cachedToken = resp.access_token;
          resolve(resp.access_token);
        }
      }
    });
    tokenClient.requestAccessToken({ prompt: cachedToken ? '' : 'consent' });
  });
}

async function findDriveFile(token) {
  const q = encodeURIComponent(`name='${DRIVE_FILE_NAME}' and trashed=false`);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 401) cachedToken = null;
  if (!res.ok) {
    throw new Error(`Drive search failed (${res.status}). Sync stopped to protect data.`);
  }
  const data = await res.json();
  return data.files?.[0]?.id || null;
}

async function downloadDriveFile(token, fileId) {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    throw new Error(`Drive download failed (${res.status}). Sync stopped to protect data.`);
  }
  return res.json();
}

async function uploadDriveFile(token, fileId, payload) {
  const metadata = { name: DRIVE_FILE_NAME, mimeType: 'application/json' };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', new Blob([JSON.stringify(payload)], { type: 'application/json' }));

  const url = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

  const res = await fetch(url, {
    method: fileId ? 'PATCH' : 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
  if (!res.ok) {
    throw new Error(`Failed to upload to Google Drive (${res.status})`);
  }
  const json = await res.json();
  return json.id || fileId;
}

function mergeById(localList, remoteList) {
  const map = new Map();
  [...(remoteList || []), ...(localList || [])].forEach((item) => {
    const existing = map.get(item.id);
    if (!existing || (item.updated_at || '') > (existing.updated_at || '')) {
      map.set(item.id, item);
    }
  });
  return Array.from(map.values());
}

function allRecordsPresent(localList, verifiedList) {
  const vMap = new Map((verifiedList || []).map((x) => [x.id, x.updated_at || '']));
  return (localList || []).every((item) => vMap.has(item.id) && vMap.get(item.id) >= (item.updated_at || ''));
}

export async function syncWithCloud({ silent = false } = {}) {
  if (!navigator.onLine) {
    if (silent) return null;
    throw new Error('You are offline. Connect to the internet to sync.');
  }

  if (silent && !cachedToken) {
    return null; // Never trigger a login popup on auto-sync
  }

  const clientId = await getSetting('google_client_id', '');
  if (!clientId) {
    if (silent) return null;
    throw new Error('Google OAuth Client ID not set. Go to More -> Sync & Shop Settings.');
  }

  const token = silent ? cachedToken : await getAccessToken(clientId);
  let fileId = await findDriveFile(token);

  const localParties = await getAll('parties');
  const localEntries = await getAll('entries');
  const localFlowers = await getAll('flowers');
  const localUsers = await getAll('users');

  let mergedParties = localParties;
  let mergedEntries = localEntries;
  let mergedFlowers = localFlowers;
  let mergedUsers = localUsers;
  let syncedAt = new Date().toISOString();
  let verifiedOk = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    const remote = fileId ? await downloadDriveFile(token, fileId) : {};
    mergedParties = mergeById(mergedParties, remote.parties);
    mergedEntries = mergeById(mergedEntries, remote.entries);
    mergedFlowers = mergeById(mergedFlowers, remote.flowers);
    mergedUsers = mergeById(mergedUsers, remote.users);
    syncedAt = new Date().toISOString();

    fileId = await uploadDriveFile(token, fileId, {
      parties: mergedParties,
      entries: mergedEntries,
      flowers: mergedFlowers,
      users: mergedUsers,
      synced_at: syncedAt
    });

    // Re-download and verify this phone's records are present
    const verified = await downloadDriveFile(token, fileId);
    const ok =
      allRecordsPresent(localParties, verified.parties) &&
      allRecordsPresent(localEntries, verified.entries) &&
      allRecordsPresent(localFlowers, verified.flowers) &&
      allRecordsPresent(localUsers, verified.users);

    if (ok) {
      mergedParties = mergeById(mergedParties, verified.parties);
      mergedEntries = mergeById(mergedEntries, verified.entries);
      mergedFlowers = mergeById(mergedFlowers, verified.flowers);
      mergedUsers = mergeById(mergedUsers, verified.users);
      verifiedOk = true;
      break;
    }
  }

  if (!verifiedOk) {
    throw new Error('Sync not confirmed. Please tap Sync again.');
  }

  for (const p of mergedParties) await putItem('parties', p, false);
  for (const e of mergedEntries) await putItem('entries', e, false);
  for (const f of mergedFlowers) await putItem('flowers', f, false);
  for (const u of mergedUsers) await putItem('users', u, false);
  await clearStore('sync_queue');
  await setSetting('last_synced_at', syncedAt);

  return {
    pulled: mergedParties.length + mergedEntries.length,
    syncedAt
  };
}
