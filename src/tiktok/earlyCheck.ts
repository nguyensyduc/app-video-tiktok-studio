import { parseStudioResponses, type CapturedResponse, type RewardsCheck } from '../core';
import { isProxyRefusal } from './insight';
import { storeIdOf, studioGet } from './native';
import { DESKTOP_UA, videoAnalyticsUrl } from './scripts';
import { studioCacheFor } from './studioCache';
import { studioUrl } from './studioDirect';

/**
 * Kiểm tra sớm bài đăng mới có bị loại khỏi Creator Rewards chưa. Danh sách Creator Rewards (reward_analytics_per_post)
 * trễ 1–2 ngày mới có video, còn API thu nhập của một video (trang thu nhập của video trong Studio) có ngay sau khi
 * đăng, kèm is_punished (đã thử 23/12/2026: video đăng 1 giờ có kết quả; video bị loại trả true, khớp danh sách).
 * Mỗi video một request, tối đa CHECK_PARALLEL video cùng lúc, có giãn cách ngẫu nhiên. Tham số chung (device_id…) lấy từ mẫu URL
 * API doanh thu của lần mở trang gần nhất (studioCache.ts). Đi qua native studioGet (proxy + cookie của kho tài khoản).
 */
export const VIDEO_REWARDS_PATH = '/tiktok/v1/creator/m10n_center/video_reward_analytics';
const YEAR_SEC = 365 * 86_400;

/** URL như trang thu nhập của video gửi: tham số chung + video_id + khung 365 ngày tới bây giờ (giây) */
export const videoRewardsUrl = (common: [string, string][], videoId: string, nowSec: number) =>
  studioUrl(VIDEO_REWARDS_PATH, [
    ...common.filter(([k]) => k !== 'video_id' && k !== 'start_date' && k !== 'end_date'),
    ['video_id', videoId],
    ['start_date', String(nowSec - YEAR_SEC)],
    ['end_date', String(nowSec)],
  ]);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Số video đọc cùng lúc cho một tài khoản (mỗi video một request, bắt đầu lệch nhau ngẫu nhiên) */
export const CHECK_PARALLEL = 5;
const between = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Kết quả kiểm tra các video `videoIds` (theo thứ tự videoIds). null: chưa có mẫu URL (chưa mở trang lần nào). Video
 * lỗi thì bỏ qua (lần làm mới sau kiểm tra lại). Ném lỗi khi native từ chối vì kho chưa gắn proxy (không bắt đầu video
 * nào nữa). stop(): dừng giữa chừng (vd. xoá tài khoản).
 * Đọc tối đa CHECK_PARALLEL video cùng lúc, mới nhất trước: các luồng bắt đầu lệch nhau 0,2–0,6 giây, mỗi luồng nghỉ
 * 0,2–0,6 giây giữa hai video. onVideo: gọi ngay sau request của từng video (kết quả, hoặc null khi lỗi / TikTok không
 * trả kết luận) – để hiện trạng thái từng dòng ngay, không chờ cả lượt.
 */
export async function checkPendingVideos(
  accountId: string,
  videoIds: string[],
  viaProxy: boolean,
  deps: {
    stop?: () => boolean;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
    onVideo?: (videoId: string, check: RewardsCheck | null) => void;
  } = {},
): Promise<RewardsCheck[] | null> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? sleep;
  const common = (await studioCacheFor(accountId)).templates?.analytics;
  if (!common) return null;
  const storeId = storeIdOf(accountId);
  const responses: (CapturedResponse | undefined)[] = [];
  let next = 0;
  let failure: unknown = null;
  let stopped = false;

  const worker = async (k: number) => {
    // Luồng thứ k bắt đầu sau k khoảng lệch ngẫu nhiên – không gửi cùng một thời điểm
    let delay = 0;
    for (let j = 0; j < k; j++) delay += between(200, 600);
    await wait(delay);
    for (let first = true; ; first = false) {
      if (failure || stopped) return;
      if (!first) await wait(between(200, 600));
      if (failure || stopped) return;
      if (deps.stop?.()) {
        stopped = true;
        return;
      }
      const i = next++;
      if (i >= videoIds.length) return;
      const id = videoIds[i];
      const url = videoRewardsUrl(common, id, Math.floor(now() / 1000));
      let check: RewardsCheck | null = null;
      try {
        const r = await studioGet(storeId, url, DESKTOP_UA, videoAnalyticsUrl(id), viaProxy);
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        const res = { url, body: JSON.parse(r.body) };
        responses[i] = res;
        check = parseStudioResponses([res], now()).checks?.find((c) => c.id === id) ?? null;
      } catch (e) {
        if (isProxyRefusal(e)) {
          failure ??= e;
          return;
        }
        if (__DEV__) console.log(`[EarlyCheck] ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
      deps.onVideo?.(id, check);
    }
  };

  await Promise.all(Array.from({ length: Math.min(CHECK_PARALLEL, videoIds.length) }, (_, k) => worker(k)));
  if (failure) throw failure;
  return parseStudioResponses(responses.filter((r): r is CapturedResponse => !!r), now()).checks ?? [];
}
