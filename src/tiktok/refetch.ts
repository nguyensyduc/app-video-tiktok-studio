import { DISQUALIFIED_WINDOW_DAYS, type ChannelData, type TiktokAccount } from '../core';

/**
 * Lần làm mới này có gọi lại API thông tin kênh / trạng thái chương trình không.
 * Trang Studio tự gọi các API này mỗi lần mở; app phải gọi lại (cùng URL) để đọc được body, vì không đọc lén
 * response của trang. Bớt các lần gọi lại không cần để nhịp request giống người dùng thật hơn:
 *  - user (tên, nickname, avatar): hiếm khi đổi → chỉ khi chưa có hoặc đã quá USER_MAX_AGE;
 *  - all_programs: đang hoạt động bình thường → tối đa mỗi PROGRAMS_MAX_AGE một lần; trạng thái khác
 *    (bị hạn chế, bị loại, chờ tham gia lại…) → mọi lần, để thấy thay đổi sớm.
 * Doanh thu, lượt xem và danh sách video thì lần nào cũng đọc. Danh sách video đọc lùi tới `postsSince`:
 *  - đầu tháng trước (ít nhất 45 ngày) nếu lần đọc đủ gần nhất đã quá POSTS_FULL_MAX_AGE (hoặc chưa có);
 *  - không thì chỉ tháng này, nhưng vẫn ít nhất DISQUALIFIED_WINDOW_DAYS + 1 ngày để không trễ việc phát hiện
 *    video bị loại trong 30 ngày.
 */
export interface RefetchPlan {
  user: boolean;
  programs: boolean;
  /** Đọc danh sách video tới video đăng trước mốc này (ms) thì dừng */
  postsSince: number;
  /** true: lần này đọc đủ tới đầu tháng trước – đọc xong thì ghi postsFullAt */
  postsFull: boolean;
}

export const USER_MAX_AGE_MS = 7 * 86_400_000;
export const PROGRAMS_MAX_AGE_MS = 6 * 3_600_000;
/** Video tháng trước: đọc lại tối đa mỗi ngày một lần */
export const POSTS_FULL_MAX_AGE_MS = 86_400_000;
const DAY = 86_400_000;
const POSTS_MIN_DAYS = 45;

/** Mốc đọc đủ: đầu tháng trước theo giờ máy, ít nhất 45 ngày */
export const fullPostsSince = (now: number) => {
  const d = new Date(now);
  return Math.min(now - POSTS_MIN_DAYS * DAY, new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime());
};

/** Mốc đọc ngắn: đầu tháng này, ít nhất 31 ngày (cửa sổ video bị loại) */
export const shortPostsSince = (now: number) => {
  const d = new Date(now);
  return Math.min(now - (DISQUALIFIED_WINDOW_DAYS + 1) * DAY, new Date(d.getFullYear(), d.getMonth(), 1).getTime());
};

export function planRefetch(
  acc: Pick<TiktokAccount, 'username' | 'nickname' | 'userCheckedAt'> | undefined,
  data: Pick<ChannelData, 'program' | 'postsFullAt'> | undefined,
  now = Date.now(),
): RefetchPlan {
  const userFresh = !!acc?.username && !!acc.nickname && acc.userCheckedAt != null && now - acc.userCheckedAt < USER_MAX_AGE_MS;
  const p = data?.program;
  const programsFresh = p?.status === 'active' && now - p.checkedAt < PROGRAMS_MAX_AGE_MS;
  const full = data?.postsFullAt;
  const postsFresh = full != null && full <= now && now - full < POSTS_FULL_MAX_AGE_MS;
  return {
    user: !userFresh,
    programs: !programsFresh,
    postsSince: postsFresh ? shortPostsSince(now) : fullPostsSince(now),
    postsFull: !postsFresh,
  };
}

/** Đọc lại hết (mặc định của StudioRefresher) – postsSince tính lúc dùng */
export const refetchAll = (now = Date.now()): RefetchPlan => ({ user: true, programs: true, postsSince: fullPostsSince(now), postsFull: true });
