import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { syncPending } from './sync';

describe('sync outbox', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    globalThis.fetch = vi.fn();
  });

  it('pushes queued events in timestamp order with stable idempotency keys', async () => {
    await db.outbox.bulkAdd([
      {
        id: '00000000-0000-4000-8000-000000000002',
        sequence: 2,
        eventType: 'RETURN',
        createdAt: '2026-11-29T10:00:02.000Z',
        status: 'pending',
        nextAttemptAt: 0,
      },
      {
        id: '00000000-0000-4000-8000-000000000001',
        sequence: 1,
        eventType: 'SALE',
        createdAt: '2026-11-29T10:00:01.000Z',
        status: 'pending',
        nextAttemptAt: 0,
      },
    ]);
    globalThis.fetch.mockResolvedValue({ ok: true });

    await syncPending();

    const eventCalls = globalThis.fetch.mock.calls.slice(1);
    expect(
      eventCalls.map((call) => call[1].headers['Idempotency-Key']),
    ).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]);
    expect(
      (await db.outbox.toArray()).every((event) => event.status === 'synced'),
    ).toBe(true);
  });

  it('stops at the first failed event so later records retain chronological order', async () => {
    await db.outbox.bulkAdd([
      {
        id: '00000000-0000-4000-8000-000000000001',
        sequence: 1,
        eventType: 'SALE',
        createdAt: '2026-11-29T10:00:01.000Z',
        status: 'pending',
        nextAttemptAt: 0,
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        sequence: 2,
        eventType: 'RETURN',
        createdAt: '2026-11-29T10:00:02.000Z',
        status: 'pending',
        nextAttemptAt: 0,
      },
    ]);
    globalThis.fetch
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, status: 503 });

    await syncPending();

    expect(
      (await db.outbox.get('00000000-0000-4000-8000-000000000001')).status,
    ).toBe('failed');
    expect(
      (await db.outbox.get('00000000-0000-4000-8000-000000000002')).status,
    ).toBe('pending');
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });
});
