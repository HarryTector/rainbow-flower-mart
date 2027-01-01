// Cloud Sync Engine using Supabase (works across 3-4 phones)
import { getAll, putItem, clearStore, getSetting } from './db.js';

export async function getSupabaseClient() {
  const url = await getSetting('supabase_url', '');
  const key = await getSetting('supabase_key', '');
  if (!url || !key || !window.supabase) return null;
  return window.supabase.createClient(url, key);
}

export async function syncWithCloud() {
  if (!navigator.onLine) {
    throw new Error('You are offline. Connect to the internet to sync.');
  }

  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Sync not configured. Go to More -> Cloud Sync Setup.');
  }

  // 1. Push local pending changes
  const queue = await getAll('sync_queue');
  for (const item of queue) {
    const { error } = await client
      .from(item.table)
      .upsert(item.payload, { onConflict: 'id' });
    if (error) throw error;
  }
  await clearStore('sync_queue');

  // 2. Pull latest data from cloud so all 3-4 phones stay in sync
  const { data: parties, error: pErr } = await client.from('parties').select('*');
  if (pErr) throw pErr;
  for (const p of parties || []) {
    await putItem('parties', p, false);
  }

  const { data: entries, error: eErr } = await client.from('entries').select('*');
  if (eErr) throw eErr;
  for (const e of entries || []) {
    await putItem('entries', e, false);
  }

  return {
    pushed: queue.length,
    pulled: (parties?.length || 0) + (entries?.length || 0)
  };
}
