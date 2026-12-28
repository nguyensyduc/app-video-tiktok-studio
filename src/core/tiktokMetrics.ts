import type {
  ChannelData,
  DailyEarning,
  DailyViews,
  DisqualifiedVideo,
  ParsedStudio,
  ProgramStatus,
  VideoInsight,
  VideoStat,
} from './tiktok';

const DAY = 86_400_000;
export const DISQUALIFIED_WINDOW_DAYS = 30;
export const VIEWS_WINDOW_DAYS = 30;
const KEEP_DAILY = 400;
const KEEP_DISQUALIFIED_DAYS = 90;
/** Giữ số liệu video đăng trong bấy nhiêu ngày gần nhất */
export const KEEP_VIDEO_DAYS = 400;
/** Khớp giới hạn của ChannelDataSchema.videos */
const MAX_VIDEOS = 2000;
export const RECENT_DAYS = 5;
/**
 * Bài đăng chưa có trong Creator Rewards (TikTok trễ 1–2 ngày), trạng thái 'unknown': trong bấy nhiêu ngày sau khi
 * đăng hiện "Chờ số liệu", quá hạn thì hiện "Không có trong Creator Rewards" (videoStatusKey). Vẫn giữ trong danh sách.
 */
export const PENDING_POST_DAYS = 7;

/** Trạng thái hiện cho video: như status, riêng bài đăng 'unknown' quá PENDING_POST_DAYS ngày → 'outside' */
export const videoStatusKey = (v: Pick<VideoStat, 'status' | 'publishedAt'>, now = Date.now()) =>
  v.status === 'unknown' && now - v.publishedAt >= PENDING_POST_DAYS * DAY ? 'outside' : v.status;
/**
 * Sau mỗi lần làm mới, đọc API thu nhập của từng video (video_reward_analytics) cho video đăng trong bấy nhiêu ngày:
 * bài đăng mới đã bị loại chưa, tổng thu nhập mới nhất (danh sách video của TikTok trễ hơn) và RPM của TikTok.
 */
export const VIDEO_CHECK_DAYS = 7;
/** Mỗi lần làm mới đọc tối đa bấy nhiêu video (mỗi video một request) */
export const MAX_VIDEO_CHECKS = 15;
/** Video đã có trong danh sách Creator Rewards: đọc lại sau bấy nhiêu lâu (bài đăng đang chờ: mọi lần làm mới) */
export const VIDEO_CHECK_MAX_AGE_MS = 60 * 60_000;

const pad = (n: number) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' theo giờ máy */
export const dateKey = (t: number | Date) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** 'YYYY-MM' theo giờ máy */
export const monthKey = (t: number | Date = Date.now()) => dateKey(t).slice(0, 7);

export interface ChannelStats {
  currency: string;
  /** Ngày mới nhất TikTok đã có số liệu (thường trễ 1–2 ngày) */
  latest: DailyEarning | null;
  /** 5 ngày gần nhất tính cả hôm nay, cũ → mới; revenue null: TikTok chưa có số ngày đó */
  recent: { date: string; revenue: number | null }[];
  /** Tổng các ngày có số trong `recent` */
  recentTotal: number;
  /** Toàn bộ doanh thu theo ngày đã lưu (cũ → mới) – để xem các khung 5 ngày trước đó */
  daily: DailyEarning[];
  /** Ngày cũ nhất có số liệu */
  firstDate: string | null;
  /** Trạng thái chương trình Creator Rewards (lần đọc gần nhất) */
  program?: ProgramStatus;
  month: string;
  monthRevenue: number;
  monthDays: number;
  /**
   * RPM 30 ngày = thu nhập Creator Rewards ÷ tổng view × 1000, cùng khung 30 ngày với views30d.
   * Tính trên TỔNG view (Studio web không có số view đủ điều kiện) nên thấp hơn RPM trong app TikTok.
   */
  rpm: number | null;
  /** Thu nhập Creator Rewards trong khung 30 ngày của views30d */
  revenue30d: number | null;
  disqualified30d: DisqualifiedVideo[];
  /** Tổng lượt xem 30 ngày gần nhất có số liệu; null: chưa có số liệu */
  views30d: number | null;
  /** Ngày cuối của cửa sổ 30 ngày (TikTok thường trễ 1–2 ngày) */
  viewsTo: string | null;
  /** Số ngày trong 30 ngày đó có số liệu lượt xem */
  viewsDays: number;
}

/** `n` ngày liên tiếp kết thúc ở `endDate` (cũ → mới); revenue null: chưa có số ngày đó */
export function revenueWindow(daily: DailyEarning[], endDate: string, n = RECENT_DAYS) {
  const byDate = new Map(daily.map((d) => [d.date, d.revenue]));
  return Array.from({ length: n }, (_, i) => {
    const date = shiftDate(endDate, i - (n - 1));
    return { date, revenue: byDate.get(date) ?? null };
  });
}

export const windowTotal = (days: { revenue: number | null }[]) => round(days.reduce((s, d) => s + (d.revenue ?? 0), 0));

export function computeStats(data: ChannelData | undefined, month: string, now = Date.now()): ChannelStats {
  const daily = data?.daily ?? [];
  const recent = revenueWindow(daily, dateKey(now));
  const inMonth = daily.filter((d) => d.date.startsWith(month));
  const since = now - DISQUALIFIED_WINDOW_DAYS * DAY;

  // 30 ngày kết thúc ở ngày mới nhất có số liệu (không tính hôm nay khi TikTok chưa có số)
  const allViews = data?.views ?? [];
  const viewsTo = allViews.length ? allViews[allViews.length - 1].date : dateKey(now);
  const viewsFrom = shiftDate(viewsTo, -(VIEWS_WINDOW_DAYS - 1));
  const recentViews = allViews.filter((v) => v.date >= viewsFrom && v.date <= viewsTo);
  const views30d = recentViews.length ? recentViews.reduce((s, v) => s + v.views, 0) : null;
  const recentRevenue = daily.filter((d) => d.date >= viewsFrom && d.date <= viewsTo);
  const revenue30d = views30d != null && recentRevenue.length ? round(recentRevenue.reduce((s, d) => s + d.revenue, 0)) : null;
  const rpm = views30d && revenue30d != null ? round((revenue30d / views30d) * 1000) : null;

  return {
    currency: data?.currency ?? 'USD',
    latest: daily.length ? daily[daily.length - 1] : null,
    recent,
    recentTotal: windowTotal(recent),
    daily,
    firstDate: daily.length ? daily[0].date : null,
    program: data?.program,
    month,
    monthRevenue: round(inMonth.reduce((s, d) => s + d.revenue, 0)),
    monthDays: inMonth.length,
    rpm,
    revenue30d,
    disqualified30d: (data?.disqualified ?? [])
      .filter((v) => v.disqualifiedAt >= since && v.disqualifiedAt <= now + DAY)
      .sort((a, b) => b.disqualifiedAt - a.disqualifiedAt),
    views30d,
    viewsTo: allViews.length ? viewsTo : null,
    viewsDays: recentViews.length,
  };
}

/** Gộp kết quả đọc mới vào dữ liệu đã lưu + thêm 1 ảnh chụp */
export function mergeParsed(prev: ChannelData | undefined, parsed: ParsedStudio, now = Date.now()): ChannelData {
  const byDate = new Map((prev?.daily ?? []).map((d) => [d.date, d]));
  for (const d of parsed.daily) byDate.set(d.date, { ...byDate.get(d.date), ...d });
  const daily = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-KEEP_DAILY);

  const viewsByDate = new Map<string, DailyViews>((prev?.views ?? []).map((v) => [v.date, v]));
  for (const v of parsed.views ?? []) viewsByDate.set(v.date, v);
  const views = [...viewsByDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-KEEP_DAILY);

  const keepFrom = now - KEEP_DISQUALIFIED_DAYS * DAY;
  const dq = new Map((prev?.disqualified ?? []).map((v) => [v.id, v]));
  const scanned = parsed.punished != null;
  if (scanned) {
    // Studio web không cho biết ngày bị loại: lần quét đầu lấy ngày đăng, sau đó lấy lúc phát hiện
    const firstScan = !prev?.postsScannedAt;
    for (const id of parsed.eligibleIds ?? []) dq.delete(id); // kháng nghị thành công
    for (const v of parsed.punished!) {
      const old = dq.get(v.id);
      const estimated = firstScan && v.publishedAt != null;
      dq.set(v.id, {
        id: v.id,
        title: v.title || old?.title || '',
        url: v.url ?? old?.url,
        publishedAt: v.publishedAt ?? old?.publishedAt,
        disqualifiedAt: old?.disqualifiedAt ?? (estimated ? v.publishedAt! : now),
        ...(old ? (old.approx ? { approx: true } : {}) : estimated ? { approx: true } : {}),
        ...(old?.thumb ? { thumb: old.thumb } : {}),
      });
    }
  }
  // Video: số mới ghi đè số cũ, giữ ảnh bìa đã tải. Video lần này không đọc tới (tháng cũ) giữ số lần trước.
  const videoById = new Map((prev?.videos ?? []).map((v) => [v.id, v]));
  for (const v of parsed.videos ?? []) {
    const old = videoById.get(v.id);
    // Ảnh bìa và thu nhập theo ngày (chỉ đọc khi bấm vào video) không có trong danh sách → giữ của lần trước
    const next: VideoStat = { ...v, ...keptFrom(old), updatedAt: now };
    delete (next as { thumbUrl?: string }).thumbUrl; // link đã ký, hết hạn sau vài giờ
    videoById.set(v.id, next);
  }
  // Bài đăng (tab Bài đăng, có ngay khi đăng): mọi video, kể cả video không có trong danh sách Creator Rewards (trễ 1–2
  // ngày với video mới; kênh chưa tham gia / bị gỡ thì không có video nào) → pending, 'unknown' tới khi danh sách hoặc
  // kiểm tra sớm có kết quả. Video đã có trong Creator Rewards: chỉ cập nhật lượt xem / tim / bình luận (số của tab
  // Bài đăng mới hơn).
  for (const p of parsed.posts ?? []) {
    const old = videoById.get(p.id);
    const counts = Object.fromEntries(
      Object.entries({ views: p.views, likes: p.likes, comments: p.comments }).filter(([, x]) => x != null),
    ) as Pick<VideoStat, 'views' | 'likes' | 'comments'>;
    if (old && !isPending(old)) {
      videoById.set(p.id, { ...old, ...counts, updatedAt: now });
      continue;
    }
    const next: VideoStat = {
      id: p.id,
      title: p.title,
      publishedAt: p.publishedAt,
      // Kiểm tra sớm đã có kết quả (đủ điều kiện / bị loại) → giữ
      status: old && isPending(old) ? old.status : 'unknown',
      pending: true,
      ...counts,
      ...keptFrom(old),
      updatedAt: now,
    };
    videoById.set(p.id, next);
  }
  // Video đã xoá / ẩn trên TikTok: tab Bài đăng đã đọc liền một mạch từ mới nhất tới postsScan.from (mới nhất trước)
  // mà không còn video (hoặc video không công khai – parsers.ts) đăng trong khoảng đó → bỏ (danh sách Creator Rewards có thể vẫn trả video đã xoá). Video bị loại
  // đã vào danh sách video bị loại thì vẫn giữ ở đó.
  if (parsed.postsScan && Number.isFinite(parsed.postsScan.from)) {
    const listed = new Set(parsed.postsScan.ids);
    for (const [id, v] of videoById) {
      if (v.publishedAt >= parsed.postsScan.from && v.publishedAt <= now && !listed.has(id)) videoById.delete(id);
    }
  }
  // API thu nhập của từng video (video_reward_analytics): mọi video lưu tổng thu nhập + RPM của TikTok. Bài đang chờ
  // đã bị loại → 'disqualified' + vào danh sách video bị loại ngay; không bị phạt → 'eligible' như app TikTok hiện
  // (vẫn pending). Trạng thái video đã có trong danh sách Creator Rewards thì theo danh sách đó.
  for (const c of parsed.checks ?? []) {
    const found = videoById.get(c.id);
    if (!found) continue;
    const v: VideoStat = {
      ...found,
      checkedAt: now,
      ...(c.rewards != null ? { checkRewards: c.rewards } : {}),
      ...(c.rpm != null ? { tiktokRpm: c.rpm } : {}),
    };
    videoById.set(c.id, v);
    if (!isPending(v)) continue;
    if (c.punished) {
      videoById.set(c.id, { ...v, status: 'disqualified', pending: true });
      const old = dq.get(c.id);
      dq.set(c.id, {
        id: c.id,
        title: v.title || c.title || old?.title || '',
        url: `https://www.tiktok.com/video/${c.id}`,
        publishedAt: v.publishedAt,
        disqualifiedAt: old?.disqualifiedAt ?? now,
        ...(old?.approx ? { approx: true } : {}),
        ...(old?.thumb ? { thumb: old.thumb } : {}),
      });
    } else {
      videoById.set(c.id, { ...v, status: 'eligible', pending: true });
      // TikTok gỡ cờ (kháng nghị thành công)
      if (v.status === 'disqualified') dq.delete(c.id);
    }
  }
  // Bài đăng bị loại phát hiện qua API thu nhập của từng video (kiểm tra sau làm mới / đọc ngầm ở danh sách) khi đã
  // đăng quá PENDING_POST_DAYS ngày: TikTok không trả ngày bị loại, lúc phát hiện không phải ngày bị loại (video tháng
  // trước mới được kiểm tra lần đầu) → lấy ngày đăng, approx. Sửa cả bản đã lưu sai (cùng điều kiện).
  for (const v of videoById.values()) {
    const e = dq.get(v.id);
    if (e && isPending(v) && v.status === 'disqualified' && !e.approx && e.disqualifiedAt - v.publishedAt > PENDING_POST_DAYS * DAY) {
      dq.set(v.id, { ...e, disqualifiedAt: v.publishedAt, approx: true });
    }
  }
  const disqualified = [...dq.values()].filter((v) => v.disqualifiedAt >= keepFrom);

  const videoFrom = now - KEEP_VIDEO_DAYS * DAY;
  const videos = [...videoById.values()].filter((v) => v.publishedAt >= videoFrom).sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, MAX_VIDEOS);

  return {
    currency: parsed.currency ?? prev?.currency,
    daily,
    views,
    postsScannedAt: prev?.postsScannedAt ?? (scanned ? now : undefined),
    postsFullAt: prev?.postsFullAt,
    program: parsed.program ? { ...parsed.program, checkedAt: now } : prev?.program,
    disqualified,
    videos,
  };
}

/** Bài đăng mới chưa có trong danh sách Creator Rewards ('unknown' không cờ: bản lưu trước khi có cờ pending) */
export const isPending = (v: Pick<VideoStat, 'pending' | 'status'>) => v.pending === true || v.status === 'unknown';

/** Đã có thu nhập mà chưa có RPM của TikTok – TikTok tính RPM sau thu nhập (trả 0 một lúc) → đọc lại mọi lần */
const awaitingRpm = (v: VideoStat) => v.tiktokRpm == null && (videoCounts(v).rewards ?? 0) > 0;

/**
 * Video cần đọc API thu nhập (mới nhất trước): đăng trong VIDEO_CHECK_DAYS ngày, chưa bị loại; bài đăng đang chờ và
 * video đã có thu nhập mà chưa có RPM thì mọi lần, video khác khi lần đọc trước đã quá 1 giờ.
 */
export const videosToCheck = (data: ChannelData | undefined, now = Date.now(), max = MAX_VIDEO_CHECKS): VideoStat[] =>
  (data?.videos ?? [])
    .filter((v) => v.publishedAt <= now && now - v.publishedAt < VIDEO_CHECK_DAYS * DAY && v.status !== 'disqualified')
    .filter(
      (v) => isPending(v) || awaitingRpm(v) || v.checkedAt == null || now - v.checkedAt >= VIDEO_CHECK_MAX_AGE_MS,
    )
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, max);

/** Ảnh bìa, số chi tiết, kết quả API thu nhập của lần trước – danh sách video / bài đăng không có → giữ khi làm mới */
function keptFrom(old: VideoStat | undefined): Partial<VideoStat> {
  if (!old) return {};
  const keys = ['thumbFile', 'insight', 'insightAt', 'checkedAt', 'checkRewards', 'tiktokRpm'] as const;
  return Object.fromEntries(keys.filter((k) => old[k] != null).map((k) => [k, old[k]]));
}

/** Video đăng trong tháng `month` ('YYYY-MM', theo giờ máy như MonthPicker), mới nhất trước */
export const videosOfMonth = (data: ChannelData | undefined, month: string): VideoStat[] =>
  (data?.videos ?? []).filter((v) => monthKey(v.publishedAt) === month).sort((a, b) => b.publishedAt - a.publishedAt);

/**
 * RPM app tự tính = thu nhập ÷ TỔNG lượt xem × 1000 → thấp hơn RPM của TikTok (trên lượt xem đủ điều kiện, đã thử
 * 26/12/2026: 0,51 so với 0,89 $). null: thiếu thu nhập hoặc chưa có view.
 */
export function videoRpm(v: VideoStat): number | null {
  const { rewards, views } = videoCounts(v);
  if (rewards == null || !views) return null;
  return round((rewards / views) * 1000);
}

/**
 * RPM hiện cho video: RPM của TikTok nếu có. Không có: video đăng tháng này → null ("—"); video tháng trước → số tự
 * tính (videoRpm), approx: true (hiện "≈"). TikTok chỉ trả RPM cho video còn mới (khoảng một tháng).
 */
export function shownRpm(v: VideoStat, now = Date.now()): { value: number; approx: boolean } | null {
  if (v.tiktokRpm != null && v.tiktokRpm > 0) return { value: v.tiktokRpm, approx: false };
  if (monthKey(v.publishedAt) === monthKey(now)) return null;
  const own = videoRpm(v);
  return own != null ? { value: own, approx: true } : null;
}

/** Video đăng chưa quá bấy nhiêu ngày: số theo ngày (7 ngày đầu) còn đổi, TikTok trễ 1–2 ngày */
export const VIDEO_INSIGHT_YOUNG_DAYS = 10;
/** Mở lại màn chi tiết video sau bấy nhiêu lâu thì đọc lại: video còn mới / video đã cũ (số theo ngày đã chốt) */
export const VIDEO_INSIGHT_MAX_AGE_MS = { young: 60 * 60_000, old: 24 * 60 * 60_000 };

/** Mở màn chi tiết video có cần đọc số liệu từ TikTok không (chưa có, hoặc đã cũ) */
export function needsVideoInsight(v: VideoStat, now = Date.now()) {
  if (!v.insight || v.insightAt == null) return true;
  const young = now - v.publishedAt < VIDEO_INSIGHT_YOUNG_DAYS * DAY;
  return now - v.insightAt >= (young ? VIDEO_INSIGHT_MAX_AGE_MS.young : VIDEO_INSIGHT_MAX_AGE_MS.old);
}

/** Lưu số liệu chi tiết vừa đọc vào video `videoId` (không có video đó → giữ nguyên) */
export function setVideoInsight(data: ChannelData, videoId: string, insight: VideoInsight, now = Date.now()): ChannelData {
  if (!data.videos.some((v) => v.id === videoId)) return data;
  return { ...data, videos: data.videos.map((v) => (v.id === videoId ? { ...v, insight, insightAt: now } : v)) };
}

/**
 * Lượt xem / tim / bình luận / thu nhập nên hiện của video. Tim, bình luận: ưu tiên số của màn chi tiết (video_info) vì
 * danh sách video (reward_analytics_per_post) có thể trả 0 dù video có tim. Lượt xem: lấy số đọc gần đây hơn.
 * Thu nhập: số lớn nhất trong 3 nguồn – danh sách video (tổng, có thể trễ: thử thật 1,15 $ khi số theo ngày đã có
 * 1,15 + 0,03 $), API thu nhập của video (tổng, mới hơn) và tổng 7 ngày đầu của màn chi tiết (≤ tổng). Cả 3 đều không
 * giảm theo thời gian nên số lớn nhất là số mới nhất, không theo lần đọc sau cùng.
 */
export function videoCounts(v: VideoStat) {
  const i = v.insight;
  const insightNewer = (v.insightAt ?? 0) > v.updatedAt;
  const days = (i?.rewards ?? []).filter((d) => d.value != null);
  const firstWeek = days.length ? round(days.reduce((s, d) => s + d.value!, 0)) : undefined;
  return {
    views: i?.plays != null && (insightNewer || v.views == null) ? i.plays : v.views,
    likes: i?.likes ?? v.likes,
    comments: i?.comments ?? v.comments,
    rewards: maxOf(v.rewards, firstWeek, v.checkRewards),
  };
}

/** Số lớn nhất trong các số đã có; không có số nào → undefined */
const maxOf = (...xs: (number | undefined)[]) => {
  const ok = xs.filter((x): x is number => x != null);
  return ok.length ? Math.max(...ok) : undefined;
};

/** 'YYYY-MM-DD' ± n ngày */
export function shiftDate(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + days));
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
