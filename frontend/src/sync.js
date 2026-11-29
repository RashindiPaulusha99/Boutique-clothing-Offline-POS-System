import { db, makeId } from './db';

const localApiUrl = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? 'http://localhost:8080'
  : '';
const apiBase = import.meta.env.VITE_API_BASE_URL ?? localApiUrl;
let syncing = false;

export async function checkServerConnection() {
  if (!apiBase) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(`${apiBase}/api/health`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function syncPending() {
  if (syncing) return;
  syncing = true;
  try {
    if (!(await checkServerConnection())) return;
    const pending = await db.outbox.orderBy('sequence').toArray();
    for (const event of pending) {
      if (event.status === 'synced') continue;
      if (event.nextAttemptAt > Date.now()) break;
      await db.outbox.update(event.id, { status: 'processing' });
      try {
        const response = await fetch(`${apiBase}/api/sync/events`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': event.id,
          },
          body: JSON.stringify(event),
          cache: 'no-store',
        });
        if (!response.ok) throw new Error(`Sync failed (${response.status})`);
        await db.outbox.update(event.id, {
          status: 'synced',
          syncedAt: new Date().toISOString(),
          lastError: null,
        });
      } catch (error) {
        const attempts = (event.attempts || 0) + 1;
        await db.outbox.update(event.id, {
          status: 'failed',
          attempts,
          lastError: error.message,
          nextAttemptAt:
            Date.now() + Math.min(300000, 1000 * 2 ** Math.min(attempts, 8)),
        });
        break;
      }
    }
  } finally {
    syncing = false;
  }
}

export async function enqueue(
  eventType,
  payload,
  createdAt = new Date().toISOString(),
) {
  const clock = (await db.syncMeta.get('outboxClock')) || {
    key: 'outboxClock',
    sequence: 0,
    lastCreatedAt: 0,
  };
  const sequence = clock.sequence + 1;
  const timestamp = Math.max(
    Date.parse(createdAt) || Date.now(),
    clock.lastCreatedAt + 1,
  );
  await db.syncMeta.put({
    key: 'outboxClock',
    sequence,
    lastCreatedAt: timestamp,
  });
  return {
    id: makeId(),
    sequence,
    eventType,
    createdAt: new Date(timestamp).toISOString(),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    payload,
  };
}
