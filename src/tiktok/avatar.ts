import { NativeModules } from 'react-native';
import type { ParsedStudio } from '../core';
import { DESKTOP_UA } from './scripts';

/** Mã ảnh avatar: đường dẫn trước "~" (phần sau là cỡ ảnh + chữ ký, đổi mỗi lần) */
export const avatarKeyOf = (url: string) => {
  try {
    return new URL(url).pathname.split('~')[0].slice(0, 300);
  } catch {
    return url.split('~')[0].slice(0, 300);
  }
};

export const isTiktokCdn = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)tiktokcdn(-[a-z]+)?\.com$/.test(u.hostname);
  } catch {
    return false;
  }
};

/**
 * Chọn link avatar của CHÍNH kênh:
 *  - biết mã ảnh (API user) → link từ API hoặc link trên trang có chứa mã đó; không có link nào khớp thì bỏ qua
 *    (thà hiện chữ cái đầu còn hơn hiện avatar người khác);
 *  - không biết mã ảnh → link đầu tiên trên trang (như bản desktop).
 */
export function pickAvatar(parsed: Pick<ParsedStudio, 'avatarUri' | 'avatarUrl'>, pageUrls: string[]): string | undefined {
  const uri = parsed.avatarUri ?? (parsed.avatarUrl ? avatarKeyOf(parsed.avatarUrl) : undefined);
  const id = uri ? imageIdOf(uri) : undefined;
  const candidates = [parsed.avatarUrl, ...pageUrls].filter((u): u is string => !!u && isTiktokCdn(u));
  if (!id) return candidates[0];
  return candidates.find((u) => imageIdOf(avatarKeyOf(u)) === id);
}

/** Mã ảnh = đoạn cuối của đường dẫn: API và trang có thể để cùng ảnh ở thư mục CDN khác nhau */
export const imageIdOf = (uriOrKey: string) => uriOrKey.split('/').filter(Boolean).pop() ?? '';

type NativeAvatar = {
  fetchAvatar?: (url: string, storeId: string, userAgent: string, requireProxy: boolean) => Promise<string | null>;
};
const N: NativeAvatar | undefined = NativeModules.TTDataStore;

/**
 * Tải avatar → data URL JPEG 96×96 để lưu cùng tài khoản (giống downloadAvatar ở bản desktop).
 * Link ký có hạn nên không dùng thẳng trong <Image>. Native (TTDataStore.fetchAvatar) đọc được mọi định dạng
 * (WebP, PNG, JPEG) và thu nhỏ, và tải qua proxy của kho `storeId`. viaProxy: tài khoản dùng proxy → kho chưa gắn proxy
 * thì native không tải (không dùng IP thật). Thiếu module native thì chỉ nhận JPEG nhỏ, và chỉ khi không dùng proxy.
 */
export async function downloadAvatar(url: string, storeId = '', viaProxy = false): Promise<string | undefined> {
  if (!isTiktokCdn(url)) return undefined;
  if (N?.fetchAvatar) {
    try {
      const data = await N.fetchAvatar(url, storeId, DESKTOP_UA, viaProxy);
      return typeof data === 'string' && data.startsWith('data:image/jpeg;base64,') ? data : undefined;
    } catch {
      return undefined;
    }
  }
  if (viaProxy) return undefined; // fetch của JS không đi qua proxy → không tải, tránh lộ IP thật
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok || !/^image\/jpe?g/.test(res.headers.get('content-type') ?? '')) return undefined;
    const blob = await res.blob();
    if (blob.size > 140_000) return undefined; // base64 ≈ ×4/3, giới hạn schema 200 000 ký tự
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    return b64 ? `data:image/jpeg;base64,${b64}` : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(t);
  }
}
