import type { VideoRewardsDaily } from './parsers';
import type { ChannelData, DailyEarning, DailyViews, DisqualifiedVideo, ParsedStudio, ProgramStatus, VideoStat } from './tiktok';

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
  const disqualified = [...dq.values()].filter((v) => v.disqualifiedAt >= keepFrom);

  // Video: số mới ghi đè số cũ, giữ ảnh bìa đã tải. Video lần này không đọc tới (tháng cũ) giữ số lần trước.
  const videoById = new Map((prev?.videos ?? []).map((v) => [v.id, v]));
  for (const v of parsed.videos ?? []) {
    const old = videoById.get(v.id);
    // Ảnh bìa và thu nhập theo ngày (chỉ đọc khi bấm vào video) không có trong danh sách → giữ của lần trước
    const next: VideoStat = { ...v, updatedAt: now };
    if (old?.thumbFile) next.thumbFile = old.thumbFile;
    if (old?.dailyRewards) {
      next.dailyRewards = old.dailyRewards;
      next.dailyRewardsAt = old.dailyRewardsAt;
    }
    delete (next as { thumbUrl?: string }).thumbUrl; // link đã ký, hết hạn sau vài giờ
    videoById.set(v.id, next);
  }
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

/** Video đăng trong tháng `month` ('YYYY-MM', theo giờ máy như MonthPicker), mới nhất trước */
export const videosOfMonth = (data: ChannelData | undefined, month: string): VideoStat[] =>
  (data?.videos ?? []).filter((v) => monthKey(v.publishedAt) === month).sort((a, b) => b.publishedAt - a.publishedAt);

/**
 * RPM của video do app tự tính = thu nhập ÷ lượt xem × 1000. Studio web không có view đủ điều kiện của từng video
 * nên số này tính trên TỔNG lượt xem → thấp hơn RPM trong app TikTok. null: thiếu thu nhập hoặc chưa có view.
 */
export function videoRpm(v: VideoStat): number | null {
  if (v.rewards == null || !v.views) return null;
  return round((v.rewards / v.views) * 1000);
}

/** Đọc thu nhập theo ngày của video sau ngày đăng bấy nhiêu ngày thì coi như đã chốt (7 ngày đầu + TikTok trễ 1–2 ngày) */
export const VIDEO_REWARDS_FINAL_DAYS = 10;
/** Chưa chốt: bấm lại vào video sau bấy nhiêu lâu mới đọc lại */
export const VIDEO_REWARDS_MAX_AGE_MS = 60 * 60_000;

/** Số theo ngày đã lưu của video là số cuối cùng (không cần đọc lại nữa) */
export const videoRewardsFinal = (v: VideoStat) =>
  v.dailyRewards != null &&
  v.dailyRewardsAt != null &&
  v.dailyRewardsAt - v.publishedAt >= VIDEO_REWARDS_FINAL_DAYS * DAY &&
  v.dailyRewards.every((d) => d.amount != null);

/** Bấm vào video có cần đọc thu nhập theo ngày từ TikTok không (chưa có, hoặc chưa chốt và đã cũ) */
export const needsVideoRewards = (v: VideoStat, now = Date.now()) =>
  !v.dailyRewards || (!videoRewardsFinal(v) && now - (v.dailyRewardsAt ?? 0) >= VIDEO_REWARDS_MAX_AGE_MS);

/** Lưu thu nhập theo ngày vừa đọc vào video `videoId` (không có video đó → giữ nguyên) */
export function setVideoRewards(data: ChannelData, videoId: string, r: VideoRewardsDaily, now = Date.now()): ChannelData {
  if (!data.videos.some((v) => v.id === videoId)) return data;
  return {
    ...data,
    videos: data.videos.map((v) => (v.id === videoId ? { ...v, dailyRewards: r.days, dailyRewardsAt: now } : v)),
  };
}

/** 'YYYY-MM-DD' ± n ngày */
export function shiftDate(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + days));
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
