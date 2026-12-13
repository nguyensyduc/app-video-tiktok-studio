import { NativeModules } from 'react-native';
import { THUMB_MAX_CHARS, type DisqualifiedVideo, type PunishedVideo } from '../core';
import { isTiktokCdn } from './avatar';
import { DESKTOP_UA } from './scripts';

type NativeThumb = {
  fetchThumb?: (url: string, storeId: string, userAgent: string, requireProxy: boolean) => Promise<string | null>;
};
const N: NativeThumb | undefined = NativeModules.TTDataStore;

/** Mỗi lần làm mới tải tối đa bấy nhiêu ảnh bìa (lần quét đầu có thể nhiều video bị loại) */
export const MAX_THUMBS_PER_REFRESH = 8;

/**
 * Video bị loại cần tải ảnh bìa: chưa có ảnh, lần đọc này có link ảnh trên CDN TikTok.
 * Link ảnh đã ký, hết hạn sau vài giờ → chỉ tải ngay sau lần đọc, không lưu link.
 */
export function thumbsToFetch(stored: DisqualifiedVideo[], punished: PunishedVideo[] | undefined) {
  const need = new Set(stored.filter((v) => !v.thumb).map((v) => v.id));
  return (punished ?? [])
    .filter((v): v is PunishedVideo & { thumbUrl: string } => need.has(v.id) && !!v.thumbUrl && isTiktokCdn(v.thumbUrl))
    .slice(0, MAX_THUMBS_PER_REFRESH);
}

/**
 * Tải ảnh bìa → data URL JPEG 90×160. Chỉ qua native (TTDataStore.fetchThumb): đi qua proxy của kho `storeId`,
 * header như Safari. Tài khoản dùng proxy (viaProxy) mà kho chưa gắn proxy thì native từ chối – không tải bằng IP
 * thật. Không có bản dự phòng bằng fetch của JS (không qua proxy, lộ UA của app).
 */
export async function downloadThumb(url: string, storeId: string, viaProxy: boolean): Promise<string | undefined> {
  if (!N?.fetchThumb || !isTiktokCdn(url)) return undefined;
  try {
    const data = await N.fetchThumb(url, storeId, DESKTOP_UA, viaProxy);
    return typeof data === 'string' && data.startsWith('data:image/jpeg;base64,') && data.length <= THUMB_MAX_CHARS
      ? data
      : undefined;
  } catch {
    return undefined;
  }
}
