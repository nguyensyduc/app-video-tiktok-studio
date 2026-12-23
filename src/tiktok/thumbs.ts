import { NativeModules } from 'react-native';
import { monthKey, THUMB_FILE_RE, THUMB_MAX_CHARS, type DisqualifiedVideo, type ParsedStudio, type PunishedVideo, type VideoStat } from '../core';
import { isTiktokCdn } from './avatar';
import { DESKTOP_UA } from './scripts';

type NativeThumb = {
  fetchThumb?: (url: string, storeId: string, userAgent: string, requireProxy: boolean) => Promise<string | null>;
  fetchThumbFile?: (url: string, storeId: string, userAgent: string, requireProxy: boolean, name: string) => Promise<string | null>;
  pruneThumbs?: (accountId: string, keep: string[] | null) => Promise<boolean>;
  getConstants?: () => { thumbsPath?: string };
  thumbsPath?: string;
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

/** Mỗi lần làm mới tải tối đa bấy nhiêu ảnh bìa cho danh sách video theo tháng */
export const MAX_VIDEO_THUMBS_PER_REFRESH = 30;

/** Video Creator Rewards hoặc bài đăng mới (item_list) vừa đọc – có link ảnh bìa */
type ParsedVideo = Pick<NonNullable<ParsedStudio['videos']>[number], 'id' | 'publishedAt' | 'thumbUrl'>;

/** Số ảnh bìa tải cùng lúc – như trình duyệt tải ảnh trong trang (thường 4–6 kết nối mỗi máy chủ) */
export const THUMB_PARALLEL = 4;

/**
 * Chạy `worker` cho từng phần tử, tối đa `limit` việc cùng lúc. Mỗi việc chờ `delay()` ms trước khi bắt đầu (lệch
 * nhau ngẫu nhiên như trình duyệt). `stop()` true → không bắt đầu thêm việc mới.
 */
export async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
  delay: () => number = () => 0,
  stop: () => boolean = () => false,
) {
  let next = 0;
  const lane = async () => {
    while (next < items.length && !stop()) {
      const item = items[next++];
      const ms = delay();
      if (ms > 0) await new Promise((r) => setTimeout(r, ms));
      if (stop()) return;
      await worker(item).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/** Tên file ảnh bìa của video: "<mã tài khoản>/<mã video>.jpg" */
export const thumbFileOf = (accountId: string, videoId: string) => `${accountId}/${videoId}.jpg`;

/**
 * Video cần tải ảnh bìa: chưa có file ảnh, lần đọc này có link trên CDN TikTok. Ưu tiên video của tháng đang xem
 * (`month`), rồi mới nhất trước.
 */
export function videoThumbsToFetch(stored: VideoStat[], parsed: ParsedVideo[] | undefined, month: string) {
  const need = new Set(stored.filter((v) => !v.thumbFile).map((v) => v.id));
  const inMonth = (v: ParsedVideo) => (monthKey(v.publishedAt) === month ? 0 : 1);
  return (parsed ?? [])
    .filter((v): v is ParsedVideo & { thumbUrl: string } => need.has(v.id) && !!v.thumbUrl && isTiktokCdn(v.thumbUrl))
    .sort((a, b) => inMonth(a) - inMonth(b) || b.publishedAt - a.publishedAt)
    .slice(0, MAX_VIDEO_THUMBS_PER_REFRESH);
}

/**
 * Tải ảnh bìa vào file trong máy (TTDataStore.fetchThumbFile). Như downloadThumb: chỉ qua native, đi qua proxy của
 * kho `storeId`; tài khoản dùng proxy mà kho chưa gắn proxy thì native từ chối. Trả tên file, undefined nếu lỗi.
 */
export async function downloadThumbFile(url: string, storeId: string, viaProxy: boolean, name: string): Promise<string | undefined> {
  if (!N?.fetchThumbFile || !isTiktokCdn(url) || !THUMB_FILE_RE.test(name)) return undefined;
  try {
    return (await N.fetchThumbFile(url, storeId, DESKTOP_UA, viaProxy, name)) === name ? name : undefined;
  } catch {
    return undefined;
  }
}

/** Xoá file ảnh bìa của tài khoản không còn dùng (keep: tên file "<mã video>.jpg"); null → xoá hết */
export async function pruneThumbs(accountId: string, keep: string[] | null): Promise<void> {
  try {
    await N?.pruneThumbs?.(accountId, keep);
  } catch {
    // Còn sót file ảnh nhỏ thì không ảnh hưởng gì
  }
}

const thumbsPath = N?.getConstants?.().thumbsPath ?? N?.thumbsPath;

/**
 * file:// của ảnh bìa đã lưu – <Image> chỉ đọc file trong máy, không tải mạng (không lộ IP thật).
 * encodeURI: đường dẫn có "Application Support" (dấu cách).
 */
export const thumbUri = (name: string | undefined) =>
  name && thumbsPath && THUMB_FILE_RE.test(name) ? `file://${encodeURI(thumbsPath)}/${name}` : undefined;
