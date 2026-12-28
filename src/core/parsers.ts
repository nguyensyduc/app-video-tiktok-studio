import type { DailyEarning, DailyViews, ParsedStudio, PostedVideo, RewardsCheck, VideoInsight, VideoShare } from './tiktok';

/**
 * Đọc số liệu từ các API nội bộ mà trang TikTok Studio (bản web) gọi:
 *
 *  - /tiktok/v1/creator/m10n_center/reward_analytics
 *      m10n_program_user_income[] → chương trình Creator Rewards (m10n_program 9):
 *      daily_estimated_income[] = { time (giây, 0h UTC), money: { units, nanos, currency } } – 120 ngày
 *  - /tiktok/v1/creator/m10n_center/reward_analytics_per_post (phân trang, 10 video/trang, mới nhất trước)
 *      video_analytics_video_list[] = { video_id_str, video_name, publish_date_unix_time, views, likes, comments,
 *        shares, saves, video_duration, video_thumbnail (link ảnh bìa đã ký), est_rewards: { units, nanos },
 *        video_analytics_programs: [{ m10n_program, program_name, is_punished }] }
 *      Số của từng video là tổng tích luỹ với video_analytics_display_time_range = 1 (mặc định của trang; 4 cũng vậy).
 *      Giá trị 2 / 3 cắt est_rewards theo khoảng ngày (video tháng trước trả 0) – đã thử 26/12/2026, đừng đổi.
 *      KHÔNG có view đủ điều kiện, RPM hay trạng thái khiếu nại (đã kiểm tra response thật 21/12/2026).
 *  - /aweme/v2/data/insight/?type_requests=[{"insigh_type":"vv_history","days":N,"end_days":E}]
 *      vv_history[] = { status, value } – N ngày, phần tử cuối là ngày (hôm nay − E); status ≠ 0: chưa có số
 *  - /aweme/v2/data/insight/?type_requests=[{"insigh_type":"video_rewards_data","aweme_id":ID}] – trang phân tích
 *    video (/tiktokstudio/analytics/<ID>) tự gọi. Thiếu các tham số chung của trang (tz_offset, device_id…) thì
 *    TikTok trả video_rewards_data.status = 2, không có số (đã thử 21/12/2026) → app gọi lại đúng URL của trang.
 *      video_rewards_data = { status, interval, total: { amount, currency_code, status },
 *        list: [{ name: "<giây, 0h UTC>", status, value: { amount, currency_code, status } }] } – 7 ngày đầu sau đăng
 *  - /tiktokstudio/api/web/user → userBaseInfo.UserProfile.UserBase.{ UniqId, NickName }; "tt-csrf-token" (trang đặt
 *    làm header tt-csrf-token cho mọi request sau – csrfTokenOf)
 *  - POST /tiktok/creator/manage/item_list/v1/ (tab Bài đăng của Studio), body { cursor, size, query: { sort_orders:
 *      [{ field_name: "post_time", order: 2 }], conditions: [] } } → item_list[] = { item_id, desc, post_time /
 *      create_time / schedule_time (giây, chuỗi), duration (ms), cover_url[], play_count, like_count, comment_count,
 *      share_count, favorite_count (chuỗi số), visibility (1 công khai, 2 ẩn), status (102 công khai, 140 ẩn),
 *      in_review, is_pinned, async_post (đang tải lên) },
 *      has_more, cursor, status_code. Không cần chữ ký hay tt-csrf-token (đã thử gọi thẳng 23/12/2026).
 *      Video có ngay khi đăng; reward_analytics_per_post chỉ có video sau khi TikTok xử lý số Creator Rewards (trễ
 *      1–2 ngày).
 *  - /tiktok/v1/creator/m10n_center/video_reward_analytics?video_id=ID&start_date=<giây>&end_date=<giây> (trang thu
 *      nhập của một video) → crp_analytics_data = { is_punished, daily_rewards[], total_rewards, rpm_metadata:
 *      { rpm_integer (RPM × 100 – trang hiện rpm_integer / 100), average_watch_time_sec, … } },
 *      video_analytics_video_info = { publish_date_unix_time, video_name, video_thumbnail, views (trễ),
 *      video_analytics_programs: [{ m10n_program, is_punished }] }. Có ngay cả khi reward_analytics_per_post chưa có
 *      video (đã thử 23/12/2026: video đăng 1 giờ) → dùng để biết sớm bài đăng mới đã bị loại chưa. Không có mã video
 *      trong body – lấy từ video_id của URL.
 *
 * TikTok có thể đổi các API này bất cứ lúc nào. Khi đó: bật "Ghi dữ liệu debug", xem file JSON trong
 * userData/tiktok-capture rồi sửa file này + parsers.test.ts.
 */

export interface CapturedResponse {
  url: string;
  body: unknown;
}

export const CREATOR_REWARDS_PROGRAM = 9;
const DAY = 86_400_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : undefined;
const at = (o: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>((v, k) => (isObj(v) ? v[k] : undefined), o);

/** { units, nanos } → số tiền */
export function money(v: unknown): number | undefined {
  if (!isObj(v)) return num(v);
  if (v.units == null && v.nanos == null) return undefined;
  return Math.round(((num(v.units) ?? 0) + (num(v.nanos) ?? 0) / 1e9) * 1e6) / 1e6;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Ngày theo UTC – doanh thu TikTok tính theo ngày UTC (mốc 0h UTC) */
export const utcDateKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const localDateKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const isCreatorRewards = (p: Obj) =>
  p.m10n_program === CREATOR_REWARDS_PROGRAM || /creator rewards/i.test(String(p.m10n_program_name ?? p.program_name ?? ''));

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

function parseRewardAnalytics(body: Obj, out: ParsedStudio) {
  const program = arr(body.m10n_program_user_income).find(isCreatorRewards);
  // Không thấy riêng Creator Rewards → dùng tổng mọi chương trình
  const series = arr(program ? program.daily_estimated_income : body.daily_estimated_income);
  // Điểm đầu chuỗi có thể là mốc lẻ (vd. 15:48) cùng ngày với điểm kế tiếp → cộng dồn theo ngày
  const byDate = new Map<string, number>();
  for (const d of series) {
    const t = num(d.time);
    const revenue = money(d.money);
    if (t == null || revenue == null) continue;
    const date = utcDateKey(t * 1000);
    byDate.set(date, (byDate.get(date) ?? 0) + revenue);
    const code = at(d, 'money', 'currency', 'code');
    if (!out.currency && typeof code === 'string' && /^[A-Z]{3}$/.test(code)) out.currency = code;
  }
  if (byDate.size >= out.daily.length) {
    out.daily = [...byDate]
      .map(([date, revenue]): DailyEarning => ({ date, revenue: Math.round(revenue * 1e6) / 1e6 }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
  }
}

function parsePerPost(body: Obj, out: ParsedStudio, seen: Set<string>) {
  out.punished ??= [];
  out.eligibleIds ??= [];
  out.videos ??= [];
  for (const v of arr(body.video_analytics_video_list)) {
    const id = typeof v.video_id_str === 'string' ? v.video_id_str : '';
    if (!/^\d{1,25}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const program = arr(v.video_analytics_programs).find(isCreatorRewards);
    if (!program) continue;
    const publishedSec = num(v.publish_date_unix_time);
    const title = typeof v.video_name === 'string' ? v.video_name.slice(0, 500) : '';
    const thumbUrl =
      typeof v.video_thumbnail === 'string' && /^https:\/\//.test(v.video_thumbnail) && v.video_thumbnail.length <= 2000
        ? v.video_thumbnail
        : undefined;
    const punished = program.is_punished === true;
    if (punished) {
      out.punished.push({
        id,
        title,
        ...(publishedSec != null ? { publishedAt: publishedSec * 1000 } : {}),
        url: `https://www.tiktok.com/video/${id}`,
        ...(thumbUrl ? { thumbUrl } : {}),
      });
    } else {
      out.eligibleIds.push(id);
    }
    if (publishedSec == null) continue;
    const rewards = money(v.est_rewards);
    const fields = { views: num(v.views), likes: num(v.likes), comments: num(v.comments), rewards, thumbUrl };
    out.videos.push({
      id,
      title,
      publishedAt: publishedSec * 1000,
      status: punished ? 'disqualified' : 'eligible',
      ...(Object.fromEntries(Object.entries(fields).filter(([, x]) => x != null)) as Partial<typeof fields>),
    });
  }
}

/** Độ dài tối thiểu của video Creator Rewards */
const CREATOR_REWARDS_MIN_MS = 60_000;

const firstNum = (o: Obj, ...keys: string[]) => {
  for (const k of keys) {
    const n = num(o[k]);
    if (n != null && n >= 0) return n;
  }
  return undefined;
};

function parseItemList(body: Obj, out: ParsedStudio, seen: Set<string>, now: number) {
  if (!Array.isArray(body.item_list)) return;
  out.posts ??= [];
  for (const v of arr(body.item_list)) {
    const id = typeof v.item_id === 'string' || typeof v.item_id === 'number' ? String(v.item_id) : '';
    if (!/^\d{1,25}$/.test(id) || seen.has(id)) continue;
    const postSec = num(v.post_time);
    // Không công khai (ẩn – "Chỉ mình tôi": visibility 2, status 140; công khai: visibility 1, status 102 – đã thử
    // 28/12/2026) → như đã xoá: không vào posts, không vào postsScan.ids (mergeParsed bỏ bản đã lưu)
    const visibility = num(v.visibility);
    const hidden = visibility != null && visibility !== 1;
    // Phạm vi đã đọc (để biết video đã xoá / ẩn): mọi bài có lúc đăng, kể cả bài bị lọc bên dưới
    if (postSec != null && postSec > 0) {
      out.postsScan ??= { from: Infinity, ids: [] };
      out.postsScan.from = Math.min(out.postsScan.from, postSec * 1000);
      if (!hidden) out.postsScan.ids.push(id);
    }
    if (hidden) continue;
    // Đang tải lên (async_post) / hẹn giờ đăng: trang Bài đăng cũng không hiện trong danh sách
    const uploading = isObj(v.async_post) ? Object.keys(v.async_post).length > 0 : !!v.async_post;
    if (postSec == null || postSec <= 0 || postSec * 1000 > now || uploading) continue;
    // Creator Rewards chỉ tính video trên 1 phút → video ngắn hơn không bao giờ có trong danh sách Creator Rewards
    const durationMs = num(v.duration);
    if (durationMs != null && durationMs > 0 && durationMs < CREATOR_REWARDS_MIN_MS) continue;
    seen.add(id);
    const cover = Array.isArray(v.cover_url) ? v.cover_url[0] : v.cover_url;
    const thumbUrl = typeof cover === 'string' && /^https:\/\//.test(cover) && cover.length <= 2000 ? cover : undefined;
    const fields = {
      views: firstNum(v, 'play_count', 'view_count'),
      likes: firstNum(v, 'like_count', 'digg_count'),
      comments: firstNum(v, 'comment_count'),
      thumbUrl,
    };
    out.posts.push({
      id,
      title: typeof v.desc === 'string' ? v.desc.slice(0, 500) : '',
      publishedAt: postSec * 1000,
      ...(Object.fromEntries(Object.entries(fields).filter(([, x]) => x != null)) as Partial<typeof fields>),
    } satisfies PostedVideo);
  }
}

function parseVideoRewardAnalytics(url: string, body: Obj, out: ParsedStudio) {
  let id = '';
  try {
    id = new URL(url).searchParams.get('video_id') ?? '';
  } catch {
    return;
  }
  if (!/^\d{1,25}$/.test(id)) return;
  const info = isObj(body.video_analytics_video_info) ? body.video_analytics_video_info : {};
  const program = arr(info.video_analytics_programs).find(isCreatorRewards);
  const crp = isObj(body.crp_analytics_data) ? body.crp_analytics_data : null;
  // Không thuộc Creator Rewards / không có số → không kết luận gì
  if (!program && typeof crp?.is_punished !== 'boolean') return;
  const publishedSec = num(info.publish_date_unix_time);
  const thumb = info.video_thumbnail;
  const check: RewardsCheck = {
    id,
    punished: program?.is_punished === true || crp?.is_punished === true,
    ...(typeof info.video_name === 'string' ? { title: info.video_name.slice(0, 500) } : {}),
    ...(publishedSec != null && publishedSec > 0 ? { publishedAt: publishedSec * 1000 } : {}),
    ...(typeof thumb === 'string' && /^https:\/\//.test(thumb) && thumb.length <= 2000 ? { thumbUrl: thumb } : {}),
  };
  const total = money(crp?.total_rewards);
  if (total != null && total >= 0) check.rewards = total;
  // RPM 0: TikTok không có số (video cũ hơn khoảng một tháng vẫn có thu nhập nhưng trả 0, đã thử 26/12/2026) → bỏ
  const rpmInt = num(at(crp, 'rpm_metadata', 'rpm_integer'));
  if (rpmInt != null && rpmInt > 0) check.rpm = rpmInt / 100;
  out.checks = [...(out.checks ?? []).filter((c) => c.id !== id), check];
}

/** tt-csrf-token trong body API user (trang Studio gửi giá trị này làm header tt-csrf-token); '' nếu không có */
export function csrfTokenOf(userBody: unknown): string {
  const t = isObj(userBody) ? userBody['tt-csrf-token'] : undefined;
  return typeof t === 'string' && /^[\w\-=.]{1,200}$/.test(t) ? t : '';
}

function parseInsight(url: string, body: Obj, out: ParsedStudio, now: number) {
  const values = Array.isArray(body.vv_history) ? body.vv_history : null;
  if (!values?.length) return;
  let days = values.length;
  let endDays = 1;
  try {
    const reqs = JSON.parse(new URL(url).searchParams.get('type_requests') ?? '[]') as Obj[];
    const r = reqs.find((x) => x.insigh_type === 'vv_history');
    days = num(r?.days) ?? days;
    endDays = num(r?.end_days) ?? endDays;
  } catch {
    /* giữ mặc định */
  }
  if (days !== values.length) return;
  const views: DailyViews[] = [];
  values.forEach((x, i) => {
    const value = isObj(x) && x.status === 0 ? num(x.value) : undefined;
    if (value == null || value < 0) return;
    views.push({ date: localDateKey(now - (endDays + (days - 1 - i)) * DAY), views: value });
  });
  if (views.length >= (out.views?.length ?? 0)) out.views = views;
}

const PROGRAM_LISTS: [string, NonNullable<ParsedStudio['program']>['status']][] = [
  ['active_m10n_programs', 'active'],
  ['eligible_to_apply_m10n_programs', 'can_apply'],
  ['ineligible_to_apply_m10n_programs', 'ineligible'],
];
const TIME_KEY = /(time|date|until|end|expire|available|unlock|reapply|rejoin)/i;

/** Mốc thời gian trong tương lai bất kỳ trong đối tượng chương trình (giây hoặc ms) – coi là ngày tham gia lại */
function futureTime(v: unknown, now: number, depth = 0): number | undefined {
  if (!isObj(v) || depth > 4) return undefined;
  for (const [k, x] of Object.entries(v)) {
    const n = TIME_KEY.test(k) ? num(x) : undefined;
    const ms = n == null ? undefined : n > 1e12 && n < 1e14 ? n : n > 1e9 && n < 1e11 ? n * 1000 : undefined;
    if (ms != null && ms > now && ms < now + 3 * 365 * DAY) return ms;
    const deep = futureTime(x, now, depth + 1);
    if (deep != null) return deep;
  }
  return undefined;
}

function parseAllPrograms(body: Obj, out: ParsedStudio, now: number) {
  for (const [list, status] of PROGRAM_LISTS) {
    const p = arr(body[list]).find((x) => x.m10n_project === CREATOR_REWARDS_PROGRAM || /creator rewards/i.test(String(x.name ?? '')));
    if (!p) continue;
    const restricted = at(p, 'access_restriction_info', 'is_access_restricted') === true;
    const button = at(p, 'web_page_info', 'button_text');
    const met = num(p.requirements_met);
    const total = num(p.total_requirements);
    const rejoinAt = futureTime(p, now);
    out.program = {
      status: status === 'active' && restricted ? 'restricted' : status,
      ...(total ? { requirementsMet: met ?? 0, totalRequirements: total } : {}),
      ...(rejoinAt != null ? { rejoinAt } : {}),
      ...(typeof button === 'string' && button ? { buttonText: button.slice(0, 80) } : {}),
    };
    return;
  }
  // Trả về danh sách nhưng không có Creator Rewards ở nhóm nào
  if (PROGRAM_LISTS.some(([list]) => Array.isArray(body[list]))) out.program = { status: 'unknown' };
}

/**
 * Mã ảnh avatar TikTok: "<thư mục>-avt-<…>/<mã ảnh>" (phần đường dẫn trước "~" trong link CDN).
 * Cùng một ảnh có thể nằm ở nhiều thư mục (vd. tos-maliva-avt-0068/X và tos-no1a-avt-0068c001-no/X).
 */
const AVT_URI = /[\w-]*-avt-[\w-]+\/[\w.-]+/;

/**
 * Tìm avatar trong các trường có tên chứa "avatar" (không phân biệt hoa thường), sâu tối đa 6 tầng.
 * Chỉ xét trường avatar để không nhặt nhầm ảnh khác trong cùng response.
 */
function findAvatar(node: unknown, underAvatar: boolean, depth: number, found: { uri?: string; url?: string }) {
  if (depth > 6 || (found.uri && found.url)) return;
  if (typeof node === 'string') {
    if (!underAvatar) return;
    const m = node.match(AVT_URI);
    if (!m) return;
    if (!found.url && /^https:\/\//.test(node) && node.length <= 2000) found.url = node;
    if (!found.uri) found.uri = m[0].slice(0, 300);
    return;
  }
  if (Array.isArray(node)) {
    for (const v of node.slice(0, 20)) findAvatar(v, underAvatar, depth + 1, found);
    return;
  }
  if (isObj(node)) {
    for (const [k, v] of Object.entries(node)) findAvatar(v, underAvatar || /avatar/i.test(k), depth + 1, found);
  }
}

function parseUser(body: Obj, out: ParsedStudio) {
  const base = at(body, 'userBaseInfo', 'UserProfile', 'UserBase');
  const username = at(base, 'UniqId');
  const nickname = at(base, 'NickName');
  if (!out.username && typeof username === 'string' && /^[\w.]{2,40}$/.test(username)) out.username = username;
  if (!out.nickname && typeof nickname === 'string' && nickname.trim()) out.nickname = nickname.slice(0, 120);
  if (!out.avatarUri) {
    const found: { uri?: string; url?: string } = {};
    findAvatar(at(body, 'userBaseInfo') ?? body, false, 0, found);
    if (found.uri) out.avatarUri = found.uri;
    if (found.url) out.avatarUrl = found.url;
  }
}

export function parseStudioResponses(responses: CapturedResponse[], now = Date.now()): ParsedStudio {
  const out: ParsedStudio = { daily: [] };
  const seen = new Set<string>();
  const seenPosts = new Set<string>();

  for (const { url, body } of responses) {
    if (!isObj(body)) continue;
    const status = body.status_code ?? body.statusCode;
    if (status != null && status !== 0) continue; // vd. 3016030 "Invalid parameters"
    const path = pathOf(url);
    if (path.endsWith('/m10n_center/reward_analytics')) parseRewardAnalytics(body, out);
    else if (path.endsWith('/m10n_center/reward_analytics_per_post')) parsePerPost(body, out, seen);
    else if (path.endsWith('/data/insight/') || path.endsWith('/data/insight')) parseInsight(url, body, out, now);
    else if (path.endsWith('/tiktokstudio/api/web/user')) parseUser(body, out);
    else if (path.endsWith('/m10n_center/all_programs')) parseAllPrograms(body, out, now);
    else if (/\/creator\/manage\/item_list\/v1\/?$/.test(path)) parseItemList(body, out, seenPosts, now);
    else if (path.endsWith('/m10n_center/video_reward_analytics')) parseVideoRewardAnalytics(url, body, out);
  }
  return out;
}

/** Loại số liệu xin trong một request insight khi mở màn chi tiết video (tên đúng như trang phân tích video gửi) */
export const VIDEO_INSIGHT_TYPES = [
  'video_info',
  'video_rewards_data',
  'video_vv_history_7d',
  'video_per_duration_realtime',
  'video_total_duration_realtime',
  'video_finish_rate_realtime',
  'video_new_followers',
  'video_traffic_source_percent_realtime',
  'item_search_terms',
  'video_retention_rate_realtime',
] as const;

/** { status, value } của TikTok → số (status ≠ 0: chưa có số) */
const statusValue = (v: unknown) => (isObj(v) && (v.status == null || v.status === 0) ? num(v.value) : undefined);
/** Dạng "realtime": { value: { status, value } } */
const realtime = (v: unknown) => (isObj(v) ? statusValue(v.value) : undefined);
const fraction = (v: number | undefined) => (v != null && v >= 0 && v <= 1 ? v : undefined);
const shares = (list: unknown): VideoShare[] | undefined => {
  if (!Array.isArray(list)) return undefined;
  const out: VideoShare[] = [];
  for (const x of arr(list)) {
    const share = fraction(num(x.value));
    if (typeof x.key === 'string' && x.key && share != null) out.push({ key: x.key.slice(0, 120), share });
  }
  return out.slice(0, 20);
};

/**
 * Body insight của màn chi tiết video (VIDEO_INSIGHT_TYPES) → VideoInsight. null: response lỗi (không lưu).
 * Cấu trúc theo response thật 21/12/2026:
 *  - video_info.statistics = { play_count, digg_count, comment_count, share_count, collect_count }; video_info.video.duration (ms);
 *    video_info.create_time (giây). Số tim / bình luận ở đây mới đúng – reward_analytics_per_post trả likes 0 dù video có tim.
 *  - video_rewards_data = { status, total, list: [{ name: "<giây, 0h UTC>", status, value: { amount, status } }] }
 *  - video_vv_history_7d = [{ status, value }] – 7 ngày UTC tính từ ngày đăng (không kèm ngày; cùng ngày với thu nhập)
 *  - video_per_duration_realtime / video_total_duration_realtime / video_finish_rate_realtime = { value: { status, value } }
 *  - video_new_followers = { status, value }
 *  - video_traffic_source_percent_realtime = { value: { status, value: [{ key, value (0–1) }] } }
 *  - item_search_terms = { status, value: [{ key, value (0–1) }] }
 *  - video_retention_rate_realtime = { value: { status, list: [{ timestamp: "<ms>", value (0–1) }] } }
 */
export function parseVideoInsight(body: unknown): VideoInsight | null {
  if (!isObj(body) || num(body.status_code) !== 0) return null;
  const out: VideoInsight = {};

  const info = body.video_info;
  const stats = at(info, 'statistics');
  if (isObj(stats)) {
    const counts: [keyof VideoInsight, string][] = [
      ['plays', 'play_count'],
      ['likes', 'digg_count'],
      ['comments', 'comment_count'],
      ['shares', 'share_count'],
      ['saves', 'collect_count'],
    ];
    for (const [k, src] of counts) {
      const n = num(stats[src]);
      if (n != null && n >= 0) (out as Record<string, unknown>)[k] = n;
    }
  }
  const durationMs = num(at(info, 'video', 'duration'));
  if (durationMs != null && durationMs > 0) out.durationSec = Math.round(durationMs / 100) / 10;

  const r = body.video_rewards_data;
  if (isObj(r)) {
    if (r.status !== 0) out.rewards = [];
    else {
      const byDate = new Map<string, number | null>();
      for (const x of arr(r.list)) {
        const sec = num(x.name);
        if (sec == null || sec <= 0) continue;
        const amount = x.status === 0 ? statusValueAmount(x.value) : undefined;
        byDate.set(utcDateKey(sec * 1000), amount != null && amount >= 0 ? amount : null);
      }
      out.rewards = [...byDate].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-31).map(([date, value]) => ({ date, value }));
    }
  }

  // Lượt xem theo ngày không kèm ngày: cùng ngày với thu nhập, không có thì đếm từ ngày đăng (UTC)
  const vv = body.video_vv_history_7d;
  if (Array.isArray(vv) && vv.length > 0 && vv.length <= 31) {
    const created = num(at(info, 'create_time'));
    const dates =
      out.rewards?.length === vv.length
        ? out.rewards.map((d) => d.date)
        : created != null && created > 0
          ? vv.map((_, i) => utcDateKey((created + i * 86_400) * 1000))
          : null;
    if (dates) out.views = vv.map((x, i) => ({ date: dates[i], value: statusValue(x) ?? null }));
  }

  const avg = realtime(body.video_per_duration_realtime);
  if (avg != null && avg >= 0) out.avgWatchSec = avg;
  const total = realtime(body.video_total_duration_realtime);
  if (total != null && total >= 0) out.totalWatchSec = total;
  const finish = fraction(realtime(body.video_finish_rate_realtime));
  if (finish != null) out.finishRate = finish;
  const followers = statusValue(body.video_new_followers);
  if (followers != null && followers >= 0) out.newFollowers = followers;

  const traffic = at(body.video_traffic_source_percent_realtime, 'value');
  if (isObj(traffic) && (traffic.status == null || traffic.status === 0)) {
    const list = shares(traffic.value);
    if (list) out.traffic = list.sort((a, b) => b.share - a.share);
  }
  const terms = body.item_search_terms;
  if (isObj(terms) && (terms.status == null || terms.status === 0)) {
    const list = shares(terms.value);
    if (list) out.searchTerms = list;
  }
  const ret = at(body.video_retention_rate_realtime, 'value');
  if (isObj(ret) && (ret.status == null || ret.status === 0) && Array.isArray(ret.list)) {
    const points = arr(ret.list)
      .map((x) => ({ sec: (num(x.timestamp) ?? -1) / 1000, rate: fraction(num(x.value)) }))
      .filter((x): x is { sec: number; rate: number } => x.sec >= 0 && x.rate != null)
      .sort((a, b) => a.sec - b.sec)
      .slice(0, 600);
    if (points.length) out.retention = points;
  }
  return out;
}

/** value của một ngày thu nhập: { amount, status } */
const statusValueAmount = (v: unknown) => (isObj(v) && (v.status == null || v.status === 0) ? num(v.amount) : undefined);
