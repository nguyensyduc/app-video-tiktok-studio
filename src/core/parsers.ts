import type { DailyEarning, DailyViews, ParsedStudio, VideoDayReward } from './tiktok';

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
 *      Số của từng video là tổng tích luỹ (bộ lọc video_analytics_display_time_range của trang chỉ áp cho biểu đồ).
 *      KHÔNG có view đủ điều kiện, RPM hay trạng thái khiếu nại (đã kiểm tra response thật 21/12/2026).
 *  - /aweme/v2/data/insight/?type_requests=[{"insigh_type":"vv_history","days":N,"end_days":E}]
 *      vv_history[] = { status, value } – N ngày, phần tử cuối là ngày (hôm nay − E); status ≠ 0: chưa có số
 *  - /aweme/v2/data/insight/?type_requests=[{"insigh_type":"video_rewards_data","aweme_id":ID}] – trang phân tích
 *    video (/tiktokstudio/analytics/<ID>) tự gọi. Thiếu các tham số chung của trang (tz_offset, device_id…) thì
 *    TikTok trả video_rewards_data.status = 2, không có số (đã thử 21/12/2026) → app gọi lại đúng URL của trang.
 *      video_rewards_data = { status, interval, total: { amount, currency_code, status },
 *        list: [{ name: "<giây, 0h UTC>", status, value: { amount, currency_code, status } }] } – 7 ngày đầu sau đăng
 *  - /tiktokstudio/api/web/user → userBaseInfo.UserProfile.UserBase.{ UniqId, NickName }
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
  }
  return out;
}

/** Thu nhập theo ngày của một video. days: [] khi TikTok trả lời được nhưng không có số cho video này. */
export interface VideoRewardsDaily {
  days: VideoDayReward[];
  /** Tổng các ngày trong `days` theo TikTok */
  total?: number;
}

/** Body của insight video_rewards_data → số theo ngày (cũ → mới). null: response hỏng / lỗi (không lưu). */
export function parseVideoRewards(body: unknown): VideoRewardsDaily | null {
  if (!isObj(body) || num(body.status_code) !== 0) return null;
  const d = body.video_rewards_data;
  if (!isObj(d)) return null;
  if (d.status !== 0) return { days: [] };
  const byDate = new Map<string, number | null>();
  for (const x of arr(d.list)) {
    const sec = num(x.name);
    if (sec == null || sec <= 0) continue;
    const v = x.value;
    const amount = x.status === 0 && isObj(v) && (v.status == null || v.status === 0) ? num(v.amount) : undefined;
    byDate.set(utcDateKey(sec * 1000), amount != null && amount >= 0 ? amount : null);
  }
  const days = [...byDate].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-31).map(([date, amount]) => ({ date, amount }));
  const total = isObj(d.total) && d.total.status === 0 ? num(d.total.amount) : undefined;
  return total != null ? { days, total } : { days };
}
