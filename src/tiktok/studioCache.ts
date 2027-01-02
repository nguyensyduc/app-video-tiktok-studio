import { z } from 'zod';
import type { InsightParams } from './insight';
import { getStudioParams, setStudioParams } from './native';
import type { StudioTemplates } from './studioDirect';

/**
 * Những gì cần để gọi thẳng API của TikTok Studio cho một tài khoản (insight.ts, studioDirect.ts), lấy từ lần mở trang
 * gần nhất: tham số chung (có device_id), mẫu URL các API, lúc mở trang. Giữ trong bộ nhớ và lưu Keychain theo tài
 * khoản (chỉ máy này, không đồng bộ iCloud) để mở lại app vẫn gọi thẳng được. Không có cookie, token hay chữ ký.
 * Xoá khi hết phiên đăng nhập hoặc xoá tài khoản.
 */
export interface StudioCache {
  insight?: InsightParams;
  templates?: StudioTemplates;
  /** Lúc mở trang Monetization gần nhất (ms) – quá PAGE_MAX_AGE_MS thì mở trang thật lại ở nền (store.ts keep) */
  pageAt?: number;
}

const Str = z.string().max(2000);
const Query = z.array(z.tuple([z.string().max(100), Str])).max(60);
const CacheSchema = z.object({
  insight: z.record(z.string().max(100), Str).optional(),
  templates: z
    .object({ user: Query.optional(), analytics: Query.optional(), posts: Query.optional(), programs: Query.optional() })
    .optional(),
  pageAt: z.number().optional(),
});

const mem = new Map<string, StudioCache>();
/** Tài khoản đã đọc Keychain (hoặc đã ghi đè) trong lần chạy app này */
const loaded = new Set<string>();
/** Ghi Keychain lần lượt theo từng tài khoản, đúng thứ tự cập nhật */
const writing = new Map<string, Promise<void>>();

const isEmpty = (c: StudioCache) => !c.insight && !c.templates && c.pageAt == null;

const persist = (accountId: string, c: StudioCache | null) => {
  const json = c && !isEmpty(c) ? JSON.stringify(c) : null;
  const next = (writing.get(accountId) ?? Promise.resolve()).then(() => setStudioParams(accountId, json));
  writing.set(accountId, next);
  return next;
};

/** Bản ghi của tài khoản: trong bộ nhớ, chưa có thì đọc Keychain (một lần mỗi lần chạy app) */
export async function studioCacheFor(accountId: string): Promise<StudioCache> {
  if (!loaded.has(accountId)) {
    const raw = await getStudioParams(accountId);
    // Trong lúc chờ có thể đã cập nhật / xoá → giữ bản mới hơn
    if (!loaded.has(accountId)) {
      loaded.add(accountId);
      try {
        const parsed = raw ? CacheSchema.safeParse(JSON.parse(raw)) : null;
        if (parsed?.success) mem.set(accountId, parsed.data as StudioCache);
      } catch {}
    }
  }
  return mem.get(accountId) ?? {};
}

/** Sửa bản ghi (fn nhận bản hiện tại – đọc Keychain trước nếu cần, để không ghi đè mất phần khác) rồi lưu Keychain */
export async function updateStudioCache(accountId: string, fn: (c: StudioCache) => StudioCache) {
  await studioCacheFor(accountId);
  const next = fn(mem.get(accountId) ?? {});
  if (isEmpty(next)) mem.delete(accountId);
  else mem.set(accountId, next);
  return persist(accountId, next);
}

/**
 * tt-csrf-token của phiên (body API user – trang Studio gửi làm header), để POST danh sách bài đăng khi gọi thẳng.
 * CHỈ giữ trong bộ nhớ của lần chạy app này, không lưu Keychain. '' : API user không trả token.
 */
const csrfTokens = new Map<string, string>();
export const csrfTokenFor = (accountId: string) => csrfTokens.get(accountId);
export const setCsrfToken = (accountId: string, token: string | null) =>
  token == null ? csrfTokens.delete(accountId) : csrfTokens.set(accountId, token);

/** Xoá hẳn (hết phiên / xoá tài khoản) */
export function forgetStudioCache(accountId: string) {
  loaded.add(accountId);
  mem.delete(accountId);
  csrfTokens.delete(accountId);
  return persist(accountId, null);
}

/** Chỉ cho test: quên bộ nhớ, lần sau đọc lại Keychain */
export function resetStudioCacheMemory() {
  mem.clear();
  csrfTokens.clear();
  loaded.clear();
  writing.clear();
}
