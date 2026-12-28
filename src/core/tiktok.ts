import { z } from 'zod';

/** Theo dõi kênh TikTok (Creator Rewards). Dữ liệu lấy từ chính trang TikTok Studio đã đăng nhập. */

export const TIKTOK_ID_RE = /^[a-f0-9]{12}$/;
export const TiktokIdSchema = z.string().regex(TIKTOK_ID_RE);

/** 'YYYY-MM-DD' */
export const DateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** 'YYYY-MM' */
export const MonthKeySchema = z.string().regex(/^\d{4}-\d{2}$/);

export const TiktokAccountSchema = z.object({
  id: TiktokIdSchema,
  label: z.string().max(80).default('Tài khoản mới'),
  username: z.string().max(80).optional(),
  nickname: z.string().max(120).optional(),
  /** Lần cuối đọc được thông tin kênh (API user) – app mobile chỉ đọc lại sau vài ngày (tiktok/refetch.ts) */
  userCheckedAt: z.number().optional(),
  /** new: chưa đăng nhập · ok: phiên còn hạn · expired: cần đăng nhập lại · error: lần làm mới gần nhất lỗi */
  status: z.enum(['new', 'ok', 'expired', 'error']).default('new'),
  lastRefreshAt: z.number().optional(),
  lastError: z.string().max(500).optional(),
  /** Các trang Studio app đã "học" khi bạn duyệt trong cửa sổ Studio – làm mới sẽ mở lại các trang này */
  pages: z.array(z.string().url()).max(8).default([]),
  /** Avatar đã thu nhỏ 96×96 (data URL JPEG, vài KB) – giao diện không tải thẳng từ CDN của TikTok */
  avatar: z.string().max(200_000).regex(/^data:image\/jpeg;base64,/).optional(),
  /** Mã ảnh avatar (phần URI trước "~") – chỉ tải lại khi avatar đổi */
  avatarKey: z.string().max(300).optional(),
  /** Proxy tài khoản này dùng (TiktokProxy.id). Không có → mạng trực tiếp. */
  proxyId: TiktokIdSchema.optional(),
});
export type TiktokAccount = z.infer<typeof TiktokAccountSchema>;

export const DailyEarningSchema = z.object({
  date: DateKeySchema,
  revenue: z.number(),
  qualifiedViews: z.number().optional(),
});
export type DailyEarning = z.infer<typeof DailyEarningSchema>;

/** Tổng lượt xem video của kênh theo ngày (mọi video, không chỉ video đủ điều kiện) */
export const DailyViewsSchema = z.object({
  date: DateKeySchema,
  views: z.number().min(0),
});
export type DailyViews = z.infer<typeof DailyViewsSchema>;

/** Giới hạn độ dài data URL ảnh bìa (ảnh 90×160 thường ~10 000 ký tự) */
export const THUMB_MAX_CHARS = 40_000;

export const DisqualifiedVideoSchema = z.object({
  id: z.string().max(64),
  title: z.string().max(500).default(''),
  /**
   * Thời điểm bị loại khỏi chương trình (ms). Studio web không trả ngày bị loại nên đây là ước tính:
   * lần quét đầu tiên lấy ngày đăng video, các lần sau lấy lúc app phát hiện video bị loại.
   */
  disqualifiedAt: z.number(),
  /** true: disqualifiedAt lấy theo ngày đăng (lần quét đầu), không phải lúc phát hiện */
  approx: z.boolean().optional(),
  publishedAt: z.number().optional(),
  reason: z.string().max(500).optional(),
  url: z.string().max(500).optional(),
  /** Ảnh bìa JPEG nhỏ (data URL, tải qua proxy của tài khoản – xem thumbs.ts). Link gốc đã ký, hết hạn sau vài giờ. */
  thumb: z.string().max(THUMB_MAX_CHARS).regex(/^data:image\/jpeg;base64,/).optional(),
});
export type DisqualifiedVideo = z.infer<typeof DisqualifiedVideoSchema>;

/** Tên file ảnh bìa trong thư mục ảnh của app: "<mã tài khoản>/<mã video>.jpg" (xem thumbs.ts) */
export const THUMB_FILE_RE = /^[a-f0-9]{12}\/\d{1,25}\.jpg$/;

/**
 * Một video trong Creator Rewards (danh sách video của Studio – reward_analytics_per_post). Số liệu là TỔNG từ lúc
 * đăng tới lần làm mới gần nhất, không phải riêng trong một tháng. Studio web không trả view đủ điều kiện / RPM của
 * từng video – RPM do app tự tính (videoRpm).
 */
/** Số của một ngày (ngày UTC như doanh thu theo ngày của kênh). value null: TikTok chưa có số ngày đó. */
export const VideoDayValueSchema = z.object({ date: DateKeySchema, value: z.number().nullable() });
export type VideoDayValue = z.infer<typeof VideoDayValueSchema>;
/** Một mục và tỉ lệ của nó (0–1): nguồn lượt xem, từ khoá tìm kiếm */
export const VideoShareSchema = z.object({ key: z.string().max(120), share: z.number().min(0).max(1) });
export type VideoShare = z.infer<typeof VideoShareSchema>;

/**
 * Số liệu chi tiết của một video từ insight của trang phân tích video (parsers.ts parseVideoInsight). Chỉ đọc khi
 * người dùng mở màn chi tiết video. Số theo ngày chỉ có cho 7 ngày đầu sau khi đăng; các số khác là tổng tới lúc đọc.
 */
export const VideoInsightSchema = z.object({
  /** Thu nhập theo ngày, 7 ngày đầu. [] : TikTok không có số cho video này */
  rewards: z.array(VideoDayValueSchema).max(31).optional(),
  /** Lượt xem theo ngày, 7 ngày đầu */
  views: z.array(VideoDayValueSchema).max(31).optional(),
  plays: z.number().min(0).optional(),
  likes: z.number().min(0).optional(),
  comments: z.number().min(0).optional(),
  shares: z.number().min(0).optional(),
  saves: z.number().min(0).optional(),
  /** Người theo dõi mới nhờ video */
  newFollowers: z.number().min(0).optional(),
  /** Thời lượng video (giây) */
  durationSec: z.number().min(0).optional(),
  /** Thời gian xem trung bình / tổng thời gian xem (giây) */
  avgWatchSec: z.number().min(0).optional(),
  totalWatchSec: z.number().min(0).optional(),
  /** Tỉ lệ xem hết (0–1) */
  finishRate: z.number().min(0).max(1).optional(),
  /** Nguồn lượt xem (key tiếng Anh của TikTok: For You, Search…) */
  traffic: z.array(VideoShareSchema).max(20).optional(),
  /** Từ khoá tìm kiếm dẫn tới video */
  searchTerms: z.array(VideoShareSchema).max(20).optional(),
  /** Tỉ lệ người xem còn ở lại theo giây */
  retention: z.array(z.object({ sec: z.number().min(0), rate: z.number().min(0).max(1) })).max(600).optional(),
});
export type VideoInsight = z.infer<typeof VideoInsightSchema>;

export const VideoStatSchema = z.object({
  id: z.string().regex(/^\d{1,25}$/),
  title: z.string().max(500).default(''),
  publishedAt: z.number(),
  views: z.number().min(0).optional(),
  likes: z.number().min(0).optional(),
  comments: z.number().min(0).optional(),
  /** Thu nhập ước tính của video */
  rewards: z.number().optional(),
  /**
   * Studio web chỉ cho biết video có bị loại khỏi Creator Rewards hay không (không có trạng thái khiếu nại).
   * 'unknown': bài đăng mới (pending) chưa biết có bị loại không – chưa có thu nhập.
   */
  status: z.enum(['eligible', 'disqualified', 'unknown']).default('unknown'),
  /**
   * true: bài đăng mới từ tab Bài đăng, danh sách Creator Rewards chưa có (trễ 1–2 ngày). Trạng thái 'unknown', hoặc
   * 'disqualified' nếu kiểm tra sớm (video_reward_analytics) thấy đã bị loại. Danh sách Creator Rewards có video thì bỏ.
   */
  pending: z.literal(true).optional(),
  /** Ảnh bìa đã tải qua proxy của tài khoản, lưu thành file trong máy (THUMB_FILE_RE) */
  thumbFile: z.string().regex(THUMB_FILE_RE).optional(),
  /** Lần làm mới gần nhất đọc được video này */
  updatedAt: z.number(),
  /** Số liệu chi tiết – chỉ đọc khi người dùng mở màn chi tiết video */
  insight: VideoInsightSchema.optional(),
  /** Lúc đọc insight */
  insightAt: z.number().optional(),
  /** Lần đọc gần nhất API thu nhập của video (video_reward_analytics) */
  checkedAt: z.number().optional(),
  /** Tổng thu nhập theo API thu nhập của video – thường mới hơn `rewards` của danh sách video */
  checkRewards: z.number().min(0).optional(),
  /**
   * RPM của TikTok như trang thu nhập của video trong Studio (trên lượt xem đủ điều kiện). Không có: TikTok không trả
   * (video cũ hơn khoảng một tháng / chưa có số) hoặc chưa đọc.
   */
  tiktokRpm: z.number().min(0).optional(),
});
export type VideoStat = z.infer<typeof VideoStatSchema>;

/**
 * Trạng thái chương trình Creator Rewards theo Studio web (/m10n_center/all_programs):
 *  - active:     nằm trong "active_m10n_programs", không bị hạn chế → đang hoạt động
 *  - restricted: đang tham gia nhưng access_restriction_info.is_access_restricted = true
 *  - can_apply:  nằm trong "eligible_to_apply" → chưa tham gia, hoặc đã hết thời hạn bị loại và đăng ký lại được
 *  - ineligible: nằm trong "ineligible_to_apply" → không đủ điều kiện / bị loại
 * Studio web KHÔNG trả lý do bị loại hay ngày được tham gia lại một cách rõ ràng; `rejoinAt` chỉ có khi
 * đối tượng chương trình chứa một mốc thời gian trong tương lai (xem parsers.ts).
 */
export const ProgramStatusSchema = z.object({
  status: z.enum(['active', 'restricted', 'can_apply', 'ineligible', 'unknown']),
  requirementsMet: z.number().optional(),
  totalRequirements: z.number().optional(),
  /** Ngày được tham gia lại (ms), nếu tìm thấy */
  rejoinAt: z.number().optional(),
  /** Chữ trên nút của TikTok (vd. "View", "Join", "Ineligible") – để đối chiếu */
  buttonText: z.string().max(80).optional(),
  checkedAt: z.number(),
});
export type ProgramStatus = z.infer<typeof ProgramStatusSchema>;

export const ChannelDataSchema = z.object({
  currency: z.string().max(8).optional(),
  daily: z.array(DailyEarningSchema).default([]),
  views: z.array(DailyViewsSchema).default([]),
  /** Lần đầu đọc được danh sách video (để biết video bị loại nào là "mới phát hiện") */
  postsScannedAt: z.number().optional(),
  /** Lần gần nhất đọc danh sách video lùi tới hết tháng trước (refetch.ts: các lần sau chỉ đọc tháng này khi còn mới) */
  postsFullAt: z.number().optional(),
  program: ProgramStatusSchema.optional(),
  disqualified: z.array(DisqualifiedVideoSchema).default([]),
  /** Mọi video Creator Rewards đã đọc được (mới nhất trước), để xem theo tháng đăng */
  videos: z.array(VideoStatSchema).max(2000).default([]),
});
export type ChannelData = z.infer<typeof ChannelDataSchema>;

/** Kết quả lần "Phát hiện proxy" gần nhất (mở trang xem IP qua đúng WebView có proxy) */
export const ProxyCheckSchema = z.object({
  ok: z.boolean(),
  at: z.number(),
  ms: z.number().optional(),
  ip: z.string().max(64).optional(),
  /** Mã nước 2 chữ, vd. "VN" */
  country: z.string().max(8).optional(),
  city: z.string().max(80).optional(),
  org: z.string().max(120).optional(),
  error: z.string().max(300).optional(),
});
export type ProxyCheck = z.infer<typeof ProxyCheckSchema>;

/** Proxy để đăng nhập / làm mới tài khoản qua IP riêng. Mật khẩu nằm trong Keychain, không lưu ở đây. */
export const TiktokProxySchema = z.object({
  id: TiktokIdSchema,
  type: z.enum(['http', 'socks5']).default('http'),
  host: z.string().min(1).max(253),
  port: z.number().int().min(1).max(65535),
  username: z.string().max(200).optional(),
  hasPassword: z.boolean().default(false),
  /** Tên gợi nhớ (không bắt buộc) */
  label: z.string().max(80).optional(),
  check: ProxyCheckSchema.optional(),
});
export type TiktokProxy = z.infer<typeof TiktokProxySchema>;

export const TiktokStateSchema = z.object({
  version: z.literal(1).default(1),
  debugCapture: z.boolean().default(false),
  accounts: z.array(TiktokAccountSchema).max(50).default([]),
  proxies: z.array(TiktokProxySchema).max(50).default([]),
  data: z.record(TiktokIdSchema, ChannelDataSchema).default({}),
});
export type TiktokState = z.infer<typeof TiktokStateSchema>;

/** Kết quả parse JSON từ Studio (trước khi gộp vào dữ liệu đã lưu) */
/** Video đang bị loại khỏi Creator Rewards (cờ is_punished trong danh sách video của Studio) */
export interface PunishedVideo {
  id: string;
  title: string;
  publishedAt?: number;
  url?: string;
  /** Link ảnh bìa trên CDN TikTok (đã ký, hết hạn sau vài giờ) */
  thumbUrl?: string;
}

/** Kiểm tra sớm một bài đăng mới (/m10n_center/video_reward_analytics – trang thu nhập của một video) */
export interface RewardsCheck {
  id: string;
  /** Đã bị loại khỏi Creator Rewards */
  punished: boolean;
  title?: string;
  publishedAt?: number;
  /** Link ảnh bìa đã ký, hết hạn sau vài giờ – không lưu */
  thumbUrl?: string;
  /** Tổng thu nhập từ lúc đăng (crp_analytics_data.total_rewards) – mới hơn số của danh sách video */
  rewards?: number;
  /** RPM của TikTok (rpm_metadata.rpm_integer / 100, trên lượt xem đủ điều kiện). Không có: TikTok trả 0 / không trả */
  rpm?: number;
}

/** Một bài đăng trong danh sách bài đăng của Studio (item_list): chưa có thu nhập / trạng thái Creator Rewards */
export interface PostedVideo {
  id: string;
  title: string;
  publishedAt: number;
  views?: number;
  likes?: number;
  comments?: number;
  /** Link ảnh bìa đã ký, hết hạn sau vài giờ – không lưu */
  thumbUrl?: string;
}

export interface ParsedStudio {
  daily: DailyEarning[];
  views?: DailyViews[];
  currency?: string;
  /** undefined: không đọc được danh sách video lần này (giữ nguyên danh sách cũ) */
  punished?: PunishedVideo[];
  /** Video trong chương trình, không bị loại (để gỡ video đã kháng nghị thành công) */
  eligibleIds?: string[];
  /** Mọi video Creator Rewards đọc được lần này, kèm link ảnh bìa (đã ký, hết hạn sau vài giờ – không lưu) */
  videos?: (Omit<VideoStat, 'thumbFile' | 'updatedAt'> & { thumbUrl?: string })[];
  /**
   * Bài đăng mới nhất theo tab Bài đăng của Studio (/tiktok/creator/manage/item_list/v1/) – có ngay khi đăng, trong khi
   * `videos` (Creator Rewards) trễ 1–2 ngày. undefined: lần này không đọc được (mergeParsed).
   */
  posts?: PostedVideo[];
  /**
   * Phạm vi tab Bài đăng đã đọc lần này: from = lúc đăng của bài cũ nhất đã đọc (ms), ids = mọi bài trong phạm vi
   * (kể cả bài bị lọc khỏi `posts`). Video đã lưu đăng trong phạm vi mà không còn trong ids → đã xoá (mergeParsed).
   */
  postsScan?: { from: number; ids: string[] };
  /** Kết quả kiểm tra sớm các bài đăng đang chờ (có bị loại chưa) */
  checks?: RewardsCheck[];
  program?: Omit<ProgramStatus, 'checkedAt'>;
  username?: string;
  nickname?: string;
  /** Mã ảnh avatar của chính kênh (API user), vd. "tos-maliva-avt-0068/abc…" – để chọn đúng ảnh trên trang */
  avatarUri?: string;
  /** Link avatar đầy đủ (đã ký) nếu API có trả */
  avatarUrl?: string;
}

export interface TiktokEvent {
  accountId: string;
  phase: 'start' | 'page' | 'done' | 'error';
  message?: string;
}
