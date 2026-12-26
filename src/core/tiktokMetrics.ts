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
 * Bài đăng chưa có trong Creator Rewards (TikTok trễ 1–2 ngày) được hiện tối đa bấy nhiêu ngày sau khi đăng, trạng
 * thái 'unknown'. Quá hạn mà vẫn chưa có → coi như không thuộc Creator Rewards, bỏ khỏi danh sách.
 */
export const PENDING_POST_DAYS = 7;
/** Mỗi lần làm mới kiểm tra sớm tối đa bấy nhiêu bài đăng đang chờ (mỗi bài một request) */
export const MAX_EARLY_CHECKS = 10;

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
    const next: VideoStat = { ...v, updatedAt: now };
    if (old?.thumbFile) next.thumbFile = old.thumbFile;
    if (old?.insight) {
      next.insight = old.insight;
      next.insightAt = old.insightAt;
    }
    delete (next as { thumbUrl?: string }).thumbUrl; // link đã ký, hết hạn sau vài giờ
    videoById.set(v.id, next);
  }
  // Bài đăng mới (tab Bài đăng, có ngay khi đăng): Creator Rewards trễ 1–2 ngày mới có video → hiện trước (pending,
  // 'unknown', chưa có thu nhập). Video đã có trong Creator Rewards: chỉ cập nhật lượt xem / tim / bình luận (số
  // của tab Bài đăng mới hơn).
  const rewardsTimes = [...videoById.values()].filter((v) => !isPending(v)).map((v) => v.publishedAt);
  /** Video Creator Rewards mới nhất đã biết – bài đăng trước đó hơn 1 ngày mà vẫn chưa có thì không thuộc Creator Rewards */
  const rewardsUpTo = rewardsTimes.length ? Math.max(...rewardsTimes) - DAY : -Infinity;
  const pendingFrom = now - PENDING_POST_DAYS * DAY;
  for (const p of parsed.posts ?? []) {
    const old = videoById.get(p.id);
    const counts = Object.fromEntries(
      Object.entries({ views: p.views, likes: p.likes, comments: p.comments }).filter(([, x]) => x != null),
    ) as Pick<VideoStat, 'views' | 'likes' | 'comments'>;
    if (old && !isPending(old)) {
      videoById.set(p.id, { ...old, ...counts, updatedAt: now });
      continue;
    }
    if (p.publishedAt < pendingFrom || p.publishedAt < rewardsUpTo) continue;
    const next: VideoStat = {
      id: p.id,
      title: p.title,
      publishedAt: p.publishedAt,
      // Kiểm tra sớm đã có kết quả (đủ điều kiện / bị loại) → giữ
      status: old && isPending(old) ? old.status : 'unknown',
      pending: true,
      ...counts,
      updatedAt: now,
    };
    if (old?.thumbFile) next.thumbFile = old.thumbFile;
    if (old?.insight) {
      next.insight = old.insight;
      next.insightAt = old.insightAt;
    }
    videoById.set(p.id, next);
  }
  // Kiểm tra sớm (video_reward_analytics): bài đang chờ đã bị loại → 'disqualified' + vào danh sách video bị loại ngay;
  // không bị phạt → 'eligible' như app TikTok hiện (vẫn pending: chưa có thu nhập). Không chờ danh sách Creator Rewards.
  // Video đã có trong danh sách Creator Rewards thì theo danh sách đó.
  for (const c of parsed.checks ?? []) {
    const v = videoById.get(c.id);
    if (!v || !isPending(v)) continue;
    if (c.punished) {
      videoById.set(c.id, { ...v, status: 'disqualified', pending: true });
      const old = dq.get(c.id);
      dq.set(c.id, {
        id: c.id,
        title: v.title || c.title || old?.title || '',
        url: `https://www.tiktok.com/video/${c.id}`,
        publishedAt: v.publishedAt,
        disqualifiedAt: old?.disqualifiedAt ?? now,
        ...(old?.thumb ? { thumb: old.thumb } : {}),
      });
    } else {
      videoById.set(c.id, { ...v, status: 'eligible', pending: true });
      // TikTok gỡ cờ (kháng nghị thành công)
      if (v.status === 'disqualified') dq.delete(c.id);
    }
  }
  // Bài đăng chờ quá lâu, hoặc Creator Rewards đã có số tới sau ngày đăng mà không có video → bỏ (video không thuộc
  // Creator Rewards, vd. dưới 1 phút). Video bị loại đã vào danh sách video bị loại thì vẫn giữ ở đó.
  for (const [id, v] of videoById) {
    if (isPending(v) && (v.publishedAt < pendingFrom || v.publishedAt < rewardsUpTo)) videoById.delete(id);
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

/**
 * Bài đăng đang chờ cần kiểm tra sớm (mới nhất trước): chưa có kết quả, hoặc đang đủ điều kiện (TikTok có thể gắn cờ
 * sau). Video đã bị loại không kiểm tra lại.
 */
export const pendingToCheck = (data: ChannelData | undefined, max = MAX_EARLY_CHECKS): VideoStat[] =>
  (data?.videos ?? [])
    .filter((v) => isPending(v) && v.status !== 'disqualified')
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, max);

/** Video đăng trong tháng `month` ('YYYY-MM', theo giờ máy như MonthPicker), mới nhất trước */
export const videosOfMonth = (data: ChannelData | undefined, month: string): VideoStat[] =>
  (data?.videos ?? []).filter((v) => monthKey(v.publishedAt) === month).sort((a, b) => b.publishedAt - a.publishedAt);

/**
 * RPM của video do app tự tính = thu nhập ÷ lượt xem × 1000. Studio web không có view đủ điều kiện của từng video
 * nên số này tính trên TỔNG lượt xem → thấp hơn RPM trong app TikTok. null: thiếu thu nhập hoặc chưa có view.
 */
export function videoRpm(v: VideoStat): number | null {
  const { rewards, views } = videoCounts(v);
  if (rewards == null || !views) return null;
  return round((rewards / views) * 1000);
}

/** Video đăng chưa quá bấy nhiêu ngày: số theo ngày (7 ngày đầu) còn đổi, TikTok trễ 1–2 ngày */
export const VIDEO_INSIGHT_YOUNG_DAYS = 10;
/** Mở lại màn chi tiết video sau bấy nhiêu lâu thì đọc lại: video còn mới / video đã cũ (số theo ngày đã chốt) */
export const VIDEO_INSIGHT_MAX_AGE_MS = { young: 60 * 60_000, old: 24 * 60 * 60_000 };

/**
 * Sau mỗi lần làm mới, tự đọc số chi tiết (insight) của video đăng trong bấy nhiêu ngày gần nhất: thu nhập trong danh
 * sách video của TikTok trễ hơn thu nhập theo ngày của từng video (videoCounts lấy số lớn hơn), nên không chờ người dùng
 * mở màn chi tiết. Tối đa RECENT_INSIGHT_MAX video mỗi lần (mỗi video một request).
 */
export const RECENT_INSIGHT_DAYS = 7;
export const RECENT_INSIGHT_MAX = 15;

/** Video cần tự đọc số chi tiết (mới nhất trước): đăng trong 7 ngày, chưa bị loại, số chi tiết chưa có hoặc đã cũ */
export const recentToReadInsight = (data: ChannelData | undefined, now = Date.now(), max = RECENT_INSIGHT_MAX): VideoStat[] =>
  (data?.videos ?? [])
    .filter((v) => v.publishedAt <= now && now - v.publishedAt < RECENT_INSIGHT_DAYS * DAY)
    .filter((v) => v.status !== 'disqualified' && needsVideoInsight(v, now))
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, max);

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
 * Thu nhập: danh sách là tổng tích luỹ, màn chi tiết chỉ có 7 ngày đầu → tổng 7 ngày đầu ≤ tổng tích luỹ. Danh sách nhỏ
 * hơn tổng 7 ngày đầu → danh sách đang trễ (thử thật: danh sách 1,15 $ trong khi thu nhập theo ngày đã có 1,15 + 0,03 $;
 * làm mới lại vẫn 1,15 $) → lấy số lớn hơn, không theo lần đọc sau cùng. Video chưa vào danh sách Creator Rewards: chỉ
 * có số chi tiết.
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
    rewards: v.rewards == null ? firstWeek : firstWeek != null && firstWeek > v.rewards ? firstWeek : v.rewards,
  };
}

/** 'YYYY-MM-DD' ± n ngày */
export function shiftDate(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + days));
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
