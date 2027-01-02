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
 *  - Luôn gọi thẳng trước, doanh thu / lượt xem đọc xong là báo ngay (onPartial), không chờ danh sách video. Lần mở
 *    trang gần nhất đã quá PAGE_MAX_AGE_MS → vẫn gọi thẳng, trả stale: true để store mở trang thật Ở NỀN sau khi đã
 *    hiện số (làm mới cookie phụ của TikTok + mẫu URL).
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
 * Danh sách bài đăng của tab Bài đăng (POST, mới nhất trước) – trang Monetization không gọi API này, app tự gọi thêm:
 * video mới chỉ vào reward_analytics_per_post sau 1–2 ngày, và video không có trong danh sách Creator Rewards (kênh
 * chưa tham gia / bị gỡ) vẫn hiện. Đọc lùi từng trang (cursor) tới plan.postsSince như danh sách Creator Rewards.
 * Body như trang Bài đăng gửi (parsers.ts).
 */
export const POSTS_LIST_PATH = '/tiktok/creator/manage/item_list/v1/';
/** Số bài đăng mỗi trang – tối đa MAX_POST_PAGES trang mỗi lần làm mới */
export const POSTS_LIST_SIZE = 20;
/** Body của trang danh sách bài đăng bắt đầu từ `cursor` (cursor của response trang trước) */
export const postsListBody = (cursor = 0) =>
  JSON.stringify({
    cursor,
    size: POSTS_LIST_SIZE,
    query: { sort_orders: [{ field_name: 'post_time', order: 2 }], conditions: [] },
  });
export const POSTS_LIST_BODY = postsListBody(0);

/**
 * Trang tiếp theo của danh sách bài đăng: cursor của trang sau, hoặc null khi đã tới video đăng trước `since` (ms) / hết
 * video / thiếu cursor (giống điều kiện dừng của captureScript)
 */
export function nextPostsCursor(body: Record<string, unknown>, since: number): number | null {
  const list = Array.isArray(body.item_list) ? (body.item_list as unknown[]) : [];
  const cursor = typeof body.cursor === 'number' ? body.cursor : typeof body.cursor === 'string' ? Number(body.cursor) : NaN;
  if (!body.has_more || !list.length || !Number.isFinite(cursor) || cursor <= 0) return null;
  const times = list.map((v) => Number(isObj(v) ? (v.post_time ?? v.create_time) : NaN)).filter((x) => x > 0);
  if (times.length && Math.min(...times) * 1000 < since) return null;
  return cursor;
}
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

export type DirectRefresh = {
  parsed: ParsedStudio;
  postsDone: boolean;
  responses: number;
  ms: number;
  timeline: string;
  /** Lần mở trang gần nhất đã quá PAGE_MAX_AGE_MS → nên mở trang ở nền để làm mới cookie + mẫu URL */
  stale: boolean;
};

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
 * onPartial: gọi ngay khi có doanh thu / lượt xem / trạng thái chương trình, mỗi lần chỉ gồm phần vừa đọc. KHÔNG báo
 * từng trang danh sách video: mergeParsed cần cả danh sách một lần (ngày bị loại của lần quét đầu, video đã xoá).
 */
export async function refreshDirect(
  accountId: string,
  plan: RefetchPlan,
  viaProxy: boolean,
  deps: { now?: () => number; wait?: (ms: number) => Promise<void>; onPartial?: (parsed: ParsedStudio) => void } = {},
): Promise<DirectRefresh | null> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? sleep;
  const started = now();
  const { templates: t, insight: params, pageAt } = await studioCacheFor(accountId);
  if (!t || !params || pageAt == null) return null;
  const stale = started < pageAt || started - pageAt > PAGE_MAX_AGE_MS;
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
      .then((body) => {
        mark(label);
        if (!stopped) deps.onPartial?.(parseStudioResponses([{ url, body }], now()));
      });
  };

  // Số chính gọi trước tiên để hiện sớm nhất
  const income = one(studioUrl(PATHS.analytics, t.analytics), 'doanh thu');
  const views = one(insightUrl(params, [{ insigh_type: 'vv_history', days: VIEW_DAYS, end_days: 1 }]), 'lượt xem');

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

  /**
   * Danh sách bài đăng (tab Bài đăng) lùi tới plan.postsSince, từng trang có giãn cách – lỗi thì dừng với các trang
   * đã đọc (chỉ thiếu video chưa có trong Creator Rewards), trừ khi kho chưa gắn proxy
   */
  const latestPosts = async () => {
    const listUrl = postsListUrl(t);
    if (!listUrl) return;
    const userBody = await user.catch(() => null);
    if (userBody) setCsrfToken(accountId, csrfTokenOf(userBody));
    const csrf = csrfTokenFor(accountId);
    if (csrf == null) return;
    await wait(between(300, 900));
    let cursor: number | null = 0;
    for (let page = 1; cursor != null && page <= MAX_POST_PAGES; page++) {
      if (stopped) return;
      if (page > 1) await wait(between(400, 1200));
      try {
        const r = await studioPost(storeId, listUrl, postsListBody(cursor), csrf, DESKTOP_UA, CONTENT_PAGE, viaProxy);
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        const body: unknown = JSON.parse(r.body);
        if (!isObj(body) || !okBody(body) || !Array.isArray(body.item_list)) throw new Error(`TikTok trả lỗi: ${r.body.slice(0, 200)}`);
        responses.push({ url: listUrl, body });
        mark(page === 1 ? 'bài đăng' : `bài đăng trang ${page}`);
        cursor = nextPostsCursor(body, plan.postsSince);
      } catch (e) {
        if (isProxyRefusal(e)) throw e;
        if (page === 1) setCsrfToken(accountId, null); // lần sau lấy lại token
        if (__DEV__) console.log(`[StudioDirect] bài đăng trang ${page}: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
  };

  try {
    const [postsDone] = await Promise.all([
      posts(),
      income,
      views,
      userNeeded,
      latestPosts(),
      plan.programs && t.programs ? one(studioUrl(PATHS.programs, t.programs), 'chương trình') : null,
    ]);
    const ms = now() - started;
    const parsed = parseStudioResponses(responses, now());
    // Tham số quá cũ có thể làm TikTok trả khung rỗng mà không báo lỗi → không coi là thành công, làm mới bằng trang
    if (stale && (!parsed.daily.length || !parsed.views?.length)) return null;
    return { parsed, postsDone, responses: responses.length, ms, timeline: marks.join(' · '), stale };
  } catch (e) {
    stopped = true;
    if (isProxyRefusal(e)) throw e;
    if (__DEV__) console.log(`[StudioDirect] không được: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}
