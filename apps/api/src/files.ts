import type { Env } from "./env.ts";

const R2_MAX_DELETE_KEYS = 1000;

type StoredFile = { body: ReadableStream; type: string; size: number };

export interface FileStore {
  put(key: string, bytes: Uint8Array, type: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  delete(keys: string | string[]): Promise<void>;
}

export function fileStore(env: Pick<Env, "FILES">): FileStore | null {
  const bucket = env.FILES;
  if (!bucket) return null;
  return {
    async put(key, bytes, type) {
      await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
    },
    async get(key) {
      const obj = await bucket.get(key);
      if (!obj) return null;
      return { body: obj.body, type: obj.httpMetadata?.contentType ?? "application/octet-stream", size: obj.size };
    },
    async delete(keys) {
      const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
      for (let i = 0; i < list.length; i += R2_MAX_DELETE_KEYS) await bucket.delete(list.slice(i, i + R2_MAX_DELETE_KEYS));
    },
  };
}
