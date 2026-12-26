import { csrfTokenOf, parseStudioResponses, type CapturedResponse, type ParsedStudio } from '../core';
import { insightUrl, isProxyRefusal } from './insight';
import { storeIdOf, studioGet, studioPost } from './native';
import type { RefetchPlan } from './refetch';
import { csrfTokenFor, setCsrfToken, studioCacheFor, updateStudioCache } from './studioCache';
import { DESKTOP_UA, MAX_POST_PAGES, MONETIZATION, VIEW_DAYS } from './scripts';

/**
 * Làm mới bằng cách gọi thẳng API của TikTok Studio, không mở trang Monetization (đã thử 21/12/2026: cùng số liệu với
 * trang, ~2–5 giây thay vì ~10 giây). Các API này không có chữ ký chống bot, nhưng cần đủ tham số chung mà trang gửi
 * kèm (device_id, odinId…). Vì vậy:
 *  - Lần làm mới bằng trang (StudioRefresher) giữ lại URL các API trang đã gọi, chỉ những tham số trong danh sách
 *    STUDIO_PARAM_KEYS (không token, không chữ ký), trong bộ nhớ + Keychain của máy (studioCache.ts – có device_id).
 *  - Cứ PAGE_MAX_AGE_MS lại mở trang thật một lần để cookie phụ của TikTok được làm mới và nhịp truy cập giống người
 *    dùng thật.
 *  - Gọi thẳng không được (thiếu tham số, TikTok trả lỗi / hết phiên) → app làm mới bằng trang như cũ (trang tự nhận ra
 *    hết phiên). Riêng lỗi kho chưa gắn proxy thì dừng hẳn, không thử cách khác.
 * Mọi request đi qua native studioGet (proxy + cookie của kho tài khoản), không dùng fetch của JS.
 */

export const PAGE_MAX_AGE_MS = 24 * 3_600_000;

const PATHS = {
  user: '/tiktokstudio/api/web/user',
  analytics: '/tiktok/v1/creator/m10n_center/reward_analytics',
  posts: '/tiktok/v1/creator/m10n_center/reward_analytics_per_post',
  programs: '/tiktok/v1/creator/m10n_center/all_programs',
} as const;

/** Tham số được giữ lại từ URL của trang – mọi thứ khác (msToken, X-Bogus, _signature…) bị bỏ */
export const STUDIO_PARAM_KEYS = new Set([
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
  'scene',
  'version_code',
  'odinId',
  'needIsVerified',
  'needProfileBio',
  'video_analytics_filter',
  'page',
]);

/**
 * Danh sách bài đăng của tab Bài đăng (POST, mới nhất trước) – trang Monetization không gọi API này, app tự gọi thêm
 * vì video mới chỉ vào reward_analytics_per_post sau 1–2 ngày. Body như trang Bài đăng gửi (parsers.ts).
 */
export const POSTS_LIST_PATH = '/tiktok/creator/manage/item_list/v1/';
/** Đủ cho vài ngày Creator Rewards chưa có số với kênh đăng ~4 video/ngày */
export const POSTS_LIST_SIZE = 20;
export const POSTS_LIST_BODY = JSON.stringify({
  cursor: 0,
  size: POSTS_LIST_SIZE,
  query: { sort_orders: [{ field_name: 'post_time', order: 2 }], conditions: [] },
});
/** Trang Bài đăng của Studio – Referer khi gọi thẳng danh sách bài đăng */
export const CONTENT_PAGE = 'https://www.tiktok.com/tiktokstudio/content';

type Query = [string, string][];
export type StudioTemplates = Partial<Record<keyof typeof PATHS, Query>>;

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
};

/** Đường dẫn + tham số (đã giải mã, đúng thứ tự) của một URL https://www.tiktok.com/… */
function splitUrl(url: string): { path: string; query: Query } | null {
  const m = /^https:\/\/www\.tiktok\.com(\/[^?#]*)(?:\?([^#]*))?/.exec(url);
  if (!m) return null;
  const query: Query = (m[2] ?? '')
    .split('&')
    .filter(Boolean)
    .map((part) => {
      const i = part.indexOf('=');
      return i < 0 ? [decode(part), ''] : [decode(part.slice(0, i)), decode(part.slice(i + 1))];
    });
  return { path: m[1], query };
}

/** Mã hoá lại mọi giá trị (kể cả [ ] trong video_analytics_filter – để nguyên thì TikTok trả "Invalid parameters") */
export const studioUrl = (path: string, query: Query) =>
  `https://www.tiktok.com${path}${query.length ? '?' : ''}${query.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;

const withParam = (query: Query, key: string, value: string): Query =>
  query.some(([k]) => k === key) ? query.map(([k, v]) => [k, k === key ? value : v]) : [...query, [key, value]];

/**
 * Mẫu URL từ các API trang Studio đã gọi: mỗi API lấy URL có nhiều tham số nhất (trang có thể gọi cùng API vài lần,
 * có lần không kèm tham số). null: trang chưa gọi API doanh thu có device_id → chưa gọi thẳng được.
 */
export function studioTemplatesOf(urls: string[]): StudioTemplates | null {
  const out: StudioTemplates = {};
  for (const u of urls) {
    const x = splitUrl(u);
    if (!x) continue;
    const key = (Object.keys(PATHS) as (keyof typeof PATHS)[]).find((k) => PATHS[k] === x.path);
    if (!key) continue;
    const query = x.query.filter(([k]) => STUDIO_PARAM_KEYS.has(k)).map(([k, v]): [string, string] => [k, v.slice(0, 2000)]);
    if (!out[key] || query.length >= out[key]!.length) out[key] = query;
  }
  return out.analytics?.some(([k, v]) => k === 'device_id' && v) ? out : null;
}

/** URL danh sách bài đăng: tham số chung (device_id…) như API doanh thu trang đã gọi. null: chưa có mẫu. */
export const postsListUrl = (t: StudioTemplates | null | undefined) =>
  t?.analytics ? studioUrl(POSTS_LIST_PATH, t.analytics) : null;

/** Lần mở trang vừa xong: lưu mẫu URL + lúc mở trang (bộ nhớ + Keychain, studioCache.ts) */
export const rememberStudioTemplates = async (accountId: string, urls: string[], now = Date.now()) => {
  const templates = studioTemplatesOf(urls);
  if (templates) await updateStudioCache(accountId, (c) => ({ ...c, templates, pageAt: now }));
};

export type DirectRefresh = { parsed: ParsedStudio; postsDone: boolean; responses: number; ms: number; timeline: string };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
/** status_code (m10n_center, insight) hoặc statusCode (user) phải là 0 */
const okBody = (b: Record<string, unknown>) => (b.status_code ?? b.statusCode ?? 0) === 0;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const between = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Làm mới bằng cách gọi thẳng, đọc đúng những gì StudioRefresher đọc (doanh thu, lượt xem VIEW_DAYS ngày, danh sách
 * video tới plan.postsSince, bài đăng mới nhất, user / all_programs khi plan cần) với nhịp như captureScript: các API
 * lệch nhau ngẫu nhiên, trang video lần lượt có giãn cách. null: không gọi thẳng được lần này → làm mới bằng trang.
 * Ném lỗi khi native từ chối vì kho chưa gắn proxy.
 */
export async function refreshDirect(
  accountId: string,
  plan: RefetchPlan,
  viaProxy: boolean,
  deps: { now?: () => number; wait?: (ms: number) => Promise<void> } = {},
): Promise<DirectRefresh | null> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? sleep;
  const started = now();
  const { templates: t, insight: params, pageAt } = await studioCacheFor(accountId);
  if (!t || !params || pageAt == null || started < pageAt || started - pageAt > PAGE_MAX_AGE_MS) return null;
  if (!t.analytics || (plan.user && !t.user) || (plan.programs && !t.programs)) return null;

  const storeId = storeIdOf(accountId);
  const responses: CapturedResponse[] = [];
  const marks: string[] = [];
  const mark = (label: string) => marks.push(`${label} ${((now() - started) / 1000).toFixed(1)}s`);
  let stopped = false;

  const get = async (url: string) => {
    if (stopped) throw new Error('stopped');
    const r = await studioGet(storeId, url, DESKTOP_UA, MONETIZATION, viaProxy);
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    const body: unknown = JSON.parse(r.body);
    if (!isObj(body) || !okBody(body)) throw new Error('TikTok trả lỗi');
    responses.push({ url, body });
    return body;
  };

  let delay = 0;
  const one = (url: string, label: string) => {
    delay += between(120, 500);
    return wait(delay)
      .then(() => get(url))
      .then(() => mark(label));
  };

  const posts = async (): Promise<boolean> => {
    if (!t.posts) return false;
    delay += between(120, 500);
    await wait(delay);
    // Mẫu URL giữ số trang của lần trang Studio gọi sau cùng (vd. page=4 khi trang đã cuộn) → luôn bắt đầu từ trang đầu,
    // không thì 10 video mới nhất không bao giờ được đọc lại khi gọi thẳng (đã gặp 26/12/2026: thu nhập video mới đứng yên)
    let j = await get(studioUrl(PATHS.posts, withParam(t.posts, 'page', '0')));
    // Trang đánh số từ 1, page=0 và page=1 cùng là trang đầu → tiếp theo là trang 2 (như captureScript)
    for (let page = 2; ; page++) {
      const list = Array.isArray(j.video_analytics_video_list) ? (j.video_analytics_video_list as unknown[]) : [];
      if (!j.has_more || !list.length) return true;
      const oldest = Math.min(...list.map((v) => (isObj(v) && typeof v.publish_date_unix_time === 'number' ? v.publish_date_unix_time : Infinity)));
      if (oldest * 1000 < plan.postsSince) return true;
      if (page > MAX_POST_PAGES) return false;
      await wait(between(400, 1200));
      try {
        j = await get(studioUrl(PATHS.posts, withParam(t.posts, 'page', String(page))));
      } catch (e) {
        if (isProxyRefusal(e)) throw e;
        return false;
      }
      mark(`video trang ${page}`);
    }
  };

  // API user: khi plan cần thông tin kênh, hoặc chưa có tt-csrf-token của phiên (để POST danh sách bài đăng). Chỉ
  // vì token thì lỗi cũng không sao – làm tiếp không có bài đăng mới.
  const needToken = csrfTokenFor(accountId) == null;
  const user: Promise<Record<string, unknown> | null> =
    t.user && (plan.user || needToken)
      ? (async () => {
          delay += between(120, 500);
          await wait(delay);
          const b = await get(studioUrl(PATHS.user, t.user!));
          mark('kênh');
          return b;
        })()
      : Promise.resolve(null);
  const userNeeded = plan.user ? user : user.catch((e) => (isProxyRefusal(e) ? Promise.reject(e) : null));

  /** Bài đăng mới nhất – lỗi thì bỏ qua (chỉ thiếu video chưa có trong Creator Rewards), trừ khi kho chưa gắn proxy */
  const latestPosts = async () => {
    const listUrl = postsListUrl(t);
    if (!listUrl) return;
    const userBody = await user.catch(() => null);
    if (userBody) setCsrfToken(accountId, csrfTokenOf(userBody));
    const csrf = csrfTokenFor(accountId);
    if (csrf == null) return;
    await wait(between(300, 900));
    if (stopped) return;
    try {
      const r = await studioPost(storeId, listUrl, POSTS_LIST_BODY, csrf, DESKTOP_UA, CONTENT_PAGE, viaProxy);
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const body: unknown = JSON.parse(r.body);
      if (!isObj(body) || !okBody(body) || !Array.isArray(body.item_list)) throw new Error(`TikTok trả lỗi: ${r.body.slice(0, 200)}`);
      responses.push({ url: listUrl, body });
      mark('bài đăng');
    } catch (e) {
      if (isProxyRefusal(e)) throw e;
      setCsrfToken(accountId, null); // lần sau lấy lại token
      if (__DEV__) console.log(`[StudioDirect] bài đăng mới: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const views = insightUrl(params, [{ insigh_type: 'vv_history', days: VIEW_DAYS, end_days: 1 }]);
  try {
    const [postsDone] = await Promise.all([
      posts(),
      one(studioUrl(PATHS.analytics, t.analytics), 'doanh thu'),
      one(views, 'lượt xem'),
      userNeeded,
      latestPosts(),
      plan.programs && t.programs ? one(studioUrl(PATHS.programs, t.programs), 'chương trình') : null,
    ]);
    const ms = now() - started;
    return { parsed: parseStudioResponses(responses, now()), postsDone, responses: responses.length, ms, timeline: marks.join(' · ') };
  } catch (e) {
    stopped = true;
    if (isProxyRefusal(e)) throw e;
    if (__DEV__) console.log(`[StudioDirect] không được: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}
