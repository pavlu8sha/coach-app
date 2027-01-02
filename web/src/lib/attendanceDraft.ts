import { createContext } from 'react';
import { supabase } from './supabase';

export const DraftOwner = createContext('');
export const draftsEnabled = import.meta.env.VITE_ATTENDANCE_DRAFTS === 'true';
export type Delta = { player_id: string; version: string | null; was: boolean | null };
type Entry = { id: string; owner: string; issued: number; nonce: string; rev: string; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };
const ttl = 43_200_000;
const enc = new TextEncoder();
const hash = async (s: string) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))));
let generation = 0;
let activeOwner = '';

function transaction<T>(run: (s: IDBObjectStore, result: (value: T) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('attendance-v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'id' });
    open.onerror = open.onblocked = () => reject(Error('storage'));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('drafts', 'readwrite');
        let result: T;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(Error('storage'));
        run(tx.objectStore('drafts'), value => { result = value; });
      } catch (e) { reject(e); } finally { db.close(); }
    };
  });
}

export async function cleanDrafts(owner?: string) {
  if (!draftsEnabled) return;
  if (!owner || activeOwner !== owner) generation++;
  activeOwner = owner ?? '';
  const current = generation;
  const keep = owner && await hash(owner);
  await transaction<void>(store => {
    const scan = store.openCursor();
    scan.onsuccess = () => {
      const cursor = scan.result;
      if (!cursor || current !== generation) return;
      if (cursor.value.owner !== keep || cursor.value.issued + ttl <= Date.now()) cursor.delete();
      cursor.continue();
    };
  });
}

export async function draftSlot(owner: string, kind: string, session: string) {
  const current = generation;
  const id = await hash(JSON.stringify([owner, kind, session]));
  const ownerHash = await hash(owner);
  const [actor, club] = owner.split('/');
  const entry = await transaction<Entry | undefined>((s, done) => {
    const read = s.get(id);
    read.onsuccess = () => {
      if (read.result && read.result.issued + ttl <= Date.now()) { s.delete(id); done(undefined); }
      else done(read.result);
    };
  });
  const nonce = entry?.nonce ?? crypto.randomUUID();
  let issued = entry?.issued;
  let rev = entry?.rev;
  let key: CryptoKey | undefined;
  const assertLive = () => {
    if (activeOwner !== owner || generation !== current || (issued !== undefined && Date.now() >= issued + ttl)) throw Error('expired');
  };
  const commit = async (next?: Entry) => {
    await transaction<void>(s => {
      const read = s.get(id);
      read.onsuccess = () => {
        if (activeOwner !== owner || generation !== current || read.result?.rev !== rev || (next && Date.now() >= next.issued + ttl)) {
          s.transaction.abort();
          return;
        }
        if (next) s.put(next);
        else s.delete(id);
      };
    });
    rev = next?.rev;
  };
  const aad = () => enc.encode(JSON.stringify([id, nonce, issued]));
  return {
    exists: !!entry,
    remaining: () => Math.max(0, (issued ?? 0) + ttl - Date.now()),
    async unlock() {
      assertLive();
      const r = await supabase.functions.invoke('attendance-draft-key', { body: { actor, club, kind, session, nonce, issued } });
      if (r.error || !Number.isSafeInteger(r.data?.issued) || (entry && entry.issued !== r.data.issued)) throw Error('access');
      issued = r.data.issued;
      assertLive();
      key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(r.data.key), c => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']);
      if (!entry) return [];
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entry.iv, additionalData: aad() }, key, entry.data);
      assertLive();
      const changes: Delta[] = JSON.parse(new TextDecoder().decode(plain));
      if (!Array.isArray(changes) || changes.some(c => typeof c.player_id !== 'string' ||
        !(c.version === null || typeof c.version === 'string') || !(c.was === null || typeof c.was === 'boolean'))) throw Error('invalid');
      return changes;
    },
    async write(changes: Delta[]) {
      assertLive();
      if (!key || !issued) throw Error('locked');
      if (!changes.length) return commit();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plain = JSON.stringify(changes.map(({ player_id, version, was }) => ({ player_id, version, was })));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad() }, key, enc.encode(plain));
      await commit({ id, owner: ownerHash, nonce, issued, rev: crypto.randomUUID(), iv, data });
    },
    remove: () => commit(),
  };
}
