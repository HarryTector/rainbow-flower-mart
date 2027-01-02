// Google Drive Sync Engine (no server: remembers email hint, reuses token until expiry)
import { getAll, putItem, clearStore, getSetting, setSetting } from './db.js?v=23';

const DRIVE_FILE_NAME = 'rainbow-flower-mart-data.json';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_KEY = 'rfm_drive_token';
const TOKEN_EXP_KEY = 'rfm_drive_token_exp';
const EMAIL_KEY = 'rfm_drive_email';

export function getValidSavedToken() {
  const token = localStorage.getItem(TOKEN_KEY);
  const exp = Number(localStorage.getItem(TOKEN_EXP_KEY) || 0);
  if (token && Date.now() < exp - 60000) return token;
  return null;
}

export function isTokenExpired() {
  const hadConsent = Boolean(localStorage.getItem('rfm_drive_consented'));
  return hadConsent && !getValidSavedToken();
}

function saveToken(token, expiresInSec = 3600) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(TOKEN_EXP_KEY, String(Date.now() + Number(expiresInSec) * 1000));
}

function clearSavedToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_EXP_KEY);
}

async function rememberAccountEmail(token) {
  if (localStorage.getItem(EMAIL_KEY)) return;
  try {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.ok) {
      const data = await res.json();
      const email = data?.user?.emailAddress;
      if (email) localStorage.setItem(EMAIL_KEY, email);
    }
  } catch {
    // Ignore optional email lookup failure
  }
}

function getAccessToken(clientId) {
  const existing = getValidSavedToken();
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    if (!window.google?.accounts?.oauth2) {
      reject(new Error('Google Sign-In not loaded yet. Check internet and try again.'));
      return;
    }
    const hadBefore = Boolean(localStorage.getItem('rfm_drive_consented'));
    const savedEmail = localStorage.getItem(EMAIL_KEY) || '';
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error) {
          reject(new Error(resp.error === 'popup_closed_by_user' ? 'Sign-in cancelled. Unsynced entries kept.' : resp.error));
        } else {
          localStorage.setItem('rfm_drive_consented', '1');
          saveToken(resp.access_token, resp.expires_in || 3600);
          resolve(resp.access_token);
        }
      }
    });
    const opts = { prompt: hadBefore ? '' : 'consent' };
    if (savedEmail) opts.hint = savedEmail;
    tokenClient.requestAccessToken(opts);
  });
}

async function findDriveFile(token) {
  const q = encodeURIComponent(`name='${DRIVE_FILE_NAME}' and trashed=false`);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 401) {
    clearSavedToken();
    throw new Error('Tap Sync to reconnect');
  }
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
  if (res.status === 401) {
    clearSavedToken();
    throw new Error('Tap Sync to reconnect');
  }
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
  if (res.status === 401) {
    clearSavedToken();
    throw new Error('Tap Sync to reconnect');
  }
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

  const savedToken = getValidSavedToken();
  if (silent && !savedToken) {
    return null; // Never open a Google popup by itself
  }

  const clientId = await getSetting('google_client_id', '');
  if (!clientId) {
    if (silent) return null;
    throw new Error('Google OAuth Client ID not set. Go to More -> Sync & Shop Settings.');
  }

  const token = silent ? savedToken : await getAccessToken(clientId);
  await rememberAccountEmail(token);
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
