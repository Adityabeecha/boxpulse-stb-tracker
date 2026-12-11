/**
 * Offline Queue Engine (works with AsyncStorage in React Native or an in-memory store in tests).
 * Stores pending actions when the device has no network signal and flushes them in FIFO order.
 */

import { STORAGE_KEYS } from '../config.js';
import {
  addPerson,
  deleteActiveBox,
  editActiveBox,
  editPerson,
  issueBatch,
  markBoxInstalled,
  transferBox,
} from '../api/sheetsApi.js';

export function createOfflineQueue(storage) {
  async function load() {
    try {
      const raw = await storage.getItem(STORAGE_KEYS.OFFLINE_QUEUE);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function save(items) {
    await storage.setItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(items));
  }

  async function enqueue(type, payload, summary) {
    const list = await load();
    const job = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type, // 'issueBatch' | 'install' | 'transfer' | 'addPerson'
      payload,
      summary: summary || type,
      createdAt: new Date().toISOString(),
    };
    list.push(job);
    await save(list);
    return list;
  }

  async function clear() {
    await save([]);
    return [];
  }

  async function flush(scriptUrl) {
    const queue = await load();
    if (queue.length === 0) {
      return { synced: 0, remaining: [], errors: [] };
    }

    const remaining = [];
    const errors = [];
    let synced = 0;

    for (let i = 0; i < queue.length; i++) {
      const job = queue[i];
      try {
        if (job.type === 'issueBatch') {
          await issueBatch(scriptUrl, job.payload);
        } else if (job.type === 'install') {
          await markBoxInstalled(scriptUrl, job.payload);
        } else if (job.type === 'transfer') {
          await transferBox(scriptUrl, job.payload);
        } else if (job.type === 'editStock') {
          await editActiveBox(scriptUrl, job.payload);
        } else if (job.type === 'deleteStock') {
          await deleteActiveBox(scriptUrl, job.payload);
        } else if (job.type === 'addPerson') {
          await addPerson(scriptUrl, job.payload);
        } else if (job.type === 'editPerson') {
          await editPerson(scriptUrl, job.payload);
        }
        synced++;
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        // If it's a network error, keep this job and all subsequent jobs in the queue
        if (isNetworkError(err)) {
          remaining.push(...queue.slice(i));
          errors.push(`Offline: ${msg}`);
          break;
        }
        // Business error (e.g. duplicate box already issued) — drop from queue & report
        errors.push(`${job.summary}: ${msg}`);
      }
    }

    await save(remaining);
    return { synced, remaining, errors };
  }

  return { load, enqueue, flush, clear };
}

export function isNetworkError(err) {
  const msg = String((err && err.message) || err || '').toLowerCase();
  return (
    msg.includes('network request failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('network error') ||
    msg.includes('timeout') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound')
  );
}
