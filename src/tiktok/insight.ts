import { parseVideoInsight, VIDEO_INSIGHT_TYPES, type VideoInsight } from '../core';
import { storeIdOf, studioGet } from './native';
import { studioCacheFor, updateStudioCache } from './studioCache';
import { DESKTOP_UA, videoAnalyticsUrl } from './scripts';

/**
 * Gọi thẳng API insight cho màn chi tiết video (không mở trang) – đã thử 21/12/2026: cùng kết quả với trang Studio,
 * ~1–2 giây thay vì ~6 giây. API này không có chữ ký, nhưng cần đủ tham số chung mà trang Studio gửi kèm mọi request
 * (thiếu thì TikTok trả status 2, không có số). Tham số lấy từ request của chính trang ở lần làm mới / lần mở trang
 * gần nhất, giữ trong bộ nhớ + Keychain của máy (studioCache.ts – có device_id, không có cookie / token / chữ ký).
 * Mọi request đi qua native (proxy của kho tài khoản), không dùng fetch của JS.
 */

/** Tham số chung của trang Studio (đúng thứ tự trang gửi), không có token / chữ ký */
export const INSIGHT_PARAM_KEYS = [
  'locale',
  'aid',
  'priority_region',
  'region',
  'tz_name',
  'app_name',
  'app_language',
  'device_platform',
  'channel',
  'device_id',
  'os',
  'screen_width',
  'screen_height',
  'browser_language',
  'browser_platform',
  'browser_name',
  'browser_version',
] as const;

export type InsightParams = Partial<Record<(typeof INSIGHT_PARAM_KEYS)[number], string>>;

/** Tham số chung từ URL các API trang Studio đã gọi (URL đầu tiên có aid + device_id). null: không có. */
export function insightParamsOf(urls: string[]): InsightParams | null {
  for (const u of urls) {
    try {
      const x = new URL(u);
      if (!/(^|\.)tiktok\.com$/.test(x.hostname)) continue;
      if (!x.searchParams.get('aid') || !x.searchParams.get('device_id')) continue;
      const out: InsightParams = {};
      for (const k of INSIGHT_PARAM_KEYS) {
        const v = x.searchParams.get(k);
        if (v) out[k] = v.slice(0, 500);
      }
      return out;
    } catch {}
  }
  return null;
}

/** tz_offset như trang gửi: giây lệch so với UTC (Việt Nam: 25200) */
export const tzOffsetSec = (now = new Date()) => String(-now.getTimezoneOffset() * 60);

/** URL API insight với tham số chung theo đúng thứ tự trang Studio gửi, rồi tz_offset và danh sách loại số liệu */
export function insightUrl(params: InsightParams, typeRequests: object[], tzOffset = tzOffsetSec()) {
  const q: [string, string][] = INSIGHT_PARAM_KEYS.filter((k) => params[k]).map((k) => [k, params[k]!]);
  q.push(['tz_offset', tzOffset]);
  q.push(['type_requests', JSON.stringify(typeRequests)]);
  return `https://www.tiktok.com/aweme/v2/data/insight/?${q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

/** URL insight của màn chi tiết video */
export const videoInsightUrl = (params: InsightParams, videoId: string, tzOffset = tzOffsetSec()) =>
  insightUrl(params, VIDEO_INSIGHT_TYPES.map((t) => ({ insigh_type: t, aweme_id: videoId })), tzOffset);

/** Lưu tham số chung của tài khoản (bộ nhớ + Keychain, studioCache.ts) */
export const rememberInsightParams = async (accountId: string, p: InsightParams | null) => {
  if (p) await updateStudioCache(accountId, (c) => ({ ...c, insight: p }));
};
export const insightParamsFor = async (accountId: string) => (await studioCacheFor(accountId)).insight;
export const forgetInsightParams = (accountId: string) => updateStudioCache(accountId, ({ insight: _drop, ...c }) => c);

/** Native từ chối vì kho chưa gắn proxy → phải dừng hẳn, không thử cách khác */
export const isProxyRefusal = (e: unknown) =>
  /proxy/i.test(String((e as { code?: string })?.code ?? '')) || /proxy/i.test(String((e as Error)?.message ?? ''));

/** Có số liệu thật (không phải bộ khung rỗng khi thiếu tham số) */
export const hasInsightData = (i: VideoInsight) => !!(i.views?.length || i.rewards?.length || i.plays != null);

/**
 * Gọi thẳng. null: không gọi thẳng được (chưa có tham số, TikTok trả lỗi / không có số) → dùng trang video (WebView).
 * Ném lỗi khi native từ chối vì kho chưa gắn proxy – KHÔNG được chuyển sang cách khác bằng IP thật (WebView cũng sẽ
 * không mở vì store gắn proxy trước).
 */
export async function fetchVideoInsightDirect(accountId: string, videoId: string, viaProxy: boolean): Promise<VideoInsight | null> {
  const params = await insightParamsFor(accountId);
  if (!params) return null;
  let r: { status: number; body: string };
  try {
    r = await studioGet(storeIdOf(accountId), videoInsightUrl(params, videoId), DESKTOP_UA, videoAnalyticsUrl(videoId), viaProxy);
  } catch (e) {
    if (isProxyRefusal(e)) throw e;
    return null;
  }
  if (r.status !== 200) return null;
  let body: unknown = null;
  try {
    body = JSON.parse(r.body);
  } catch {
    return null;
  }
  const insight = parseVideoInsight(body);
  if (!insight || !hasInsightData(insight)) {
    // Tham số có thể đã cũ → bỏ, lần sau lấy lại từ trang
    await forgetInsightParams(accountId);
    return null;
  }
  return insight;
}
