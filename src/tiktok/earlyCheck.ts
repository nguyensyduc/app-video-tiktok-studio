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
 * Mỗi video một request, lần lượt có giãn cách như người bấm xem từng video. Tham số chung (device_id…) lấy từ mẫu URL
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

/**
 * Kết quả kiểm tra các video `videoIds`. null: chưa có mẫu URL (chưa mở trang lần nào). Video lỗi thì bỏ qua (lần làm
 * mới sau kiểm tra lại). Ném lỗi khi native từ chối vì kho chưa gắn proxy. stop(): dừng giữa chừng (vd. xoá tài khoản).
 */
export async function checkPendingVideos(
  accountId: string,
  videoIds: string[],
  viaProxy: boolean,
  deps: { stop?: () => boolean; now?: () => number; wait?: (ms: number) => Promise<void> } = {},
): Promise<RewardsCheck[] | null> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? sleep;
  const common = (await studioCacheFor(accountId)).templates?.analytics;
  if (!common) return null;
  const storeId = storeIdOf(accountId);
  const responses: CapturedResponse[] = [];
  for (const id of videoIds) {
    await wait(400 + Math.random() * 800);
    if (deps.stop?.()) break;
    const url = videoRewardsUrl(common, id, Math.floor(now() / 1000));
    try {
      const r = await studioGet(storeId, url, DESKTOP_UA, videoAnalyticsUrl(id), viaProxy);
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      responses.push({ url, body: JSON.parse(r.body) });
    } catch (e) {
      if (isProxyRefusal(e)) throw e;
      if (__DEV__) console.log(`[EarlyCheck] ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return parseStudioResponses(responses, now()).checks ?? [];
}
