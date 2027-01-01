// Google Drive Sync Engine (uses one shared Gmail account across 3-4 phones)
import { getAll, putItem, clearStore, getSetting } from './db.js';

const DRIVE_FILE_NAME = 'rainbow-flower-mart-data.json';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let cachedToken = null;

function getAccessToken(clientId) {
  return new Promise((resolve, reject) => {
    if (!window.google?.accounts?.oauth2) {
      reject(new Error('Google Sign-In not loaded yet. Please try again.'));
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
  const data = await res.json();
  return data.files?.[0]?.id || null;
}

async function downloadDriveFile(token, fileId) {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) return { parties: [], entries: [] };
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
  if (!res.ok) throw new Error('Failed to upload to Google Drive');
}

function mergeById(localList, remoteList) {
  const map = new Map();
  [...remoteList, ...localList].forEach((item) => {
    const existing = map.get(item.id);
    if (!existing || (item.updated_at || '') > (existing.updated_at || '')) {
      map.set(item.id, item);
    }
  });
  return Array.from(map.values());
}

export async function syncWithCloud() {
  if (!navigator.onLine) {
    throw new Error('You are offline. Connect to the internet to sync.');
  }

  const clientId = await getSetting('google_client_id', '570624770236-tt03sgs3n319b86an0jr0nm4fbgl9beb.apps.googleusercontent.com');
  if (!clientId) {
    throw new Error('Google Drive Sync not configured. Go to More -> Google Drive Sync.');
  }

  const token = await getAccessToken(clientId);
  const fileId = await findDriveFile(token);

  const remote = fileId ? await downloadDriveFile(token, fileId) : { parties: [], entries: [] };
  const localParties = await getAll('parties');
  const localEntries = await getAll('entries');

  const mergedParties = mergeById(localParties, remote.parties || []);
  const mergedEntries = mergeById(localEntries, remote.entries || []);

  await uploadDriveFile(token, fileId, {
    parties: mergedParties,
    entries: mergedEntries,
    synced_at: new Date().toISOString()
  });

  for (const p of mergedParties) await putItem('parties', p, false);
  for (const e of mergedEntries) await putItem('entries', e, false);
  await clearStore('sync_queue');

  return {
    pushed: localParties.length + localEntries.length,
    pulled: mergedParties.length + mergedEntries.length
  };
}
