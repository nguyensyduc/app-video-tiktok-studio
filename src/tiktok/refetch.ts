import type { ChannelData, TiktokAccount } from '../core';

/**
 * Lần làm mới này có gọi lại API thông tin kênh / trạng thái chương trình không.
 * Trang Studio tự gọi các API này mỗi lần mở; app phải gọi lại (cùng URL) để đọc được body, vì không đọc lén
 * response của trang. Bớt các lần gọi lại không cần để nhịp request giống người dùng thật hơn:
 *  - user (tên, nickname, avatar): hiếm khi đổi → chỉ khi chưa có hoặc đã quá USER_MAX_AGE;
 *  - all_programs: đang hoạt động bình thường → tối đa mỗi PROGRAMS_MAX_AGE một lần; trạng thái khác
 *    (bị hạn chế, bị loại, chờ tham gia lại…) → mọi lần, để thấy thay đổi sớm.
 * Doanh thu, danh sách video và lượt xem thì lần nào cũng đọc.
 */
export interface RefetchPlan {
  user: boolean;
  programs: boolean;
}

export const USER_MAX_AGE_MS = 7 * 86_400_000;
export const PROGRAMS_MAX_AGE_MS = 6 * 3_600_000;

export function planRefetch(
  acc: Pick<TiktokAccount, 'username' | 'nickname' | 'userCheckedAt'> | undefined,
  data: Pick<ChannelData, 'program'> | undefined,
  now = Date.now(),
): RefetchPlan {
  const userFresh = !!acc?.username && !!acc.nickname && acc.userCheckedAt != null && now - acc.userCheckedAt < USER_MAX_AGE_MS;
  const p = data?.program;
  const programsFresh = p?.status === 'active' && now - p.checkedAt < PROGRAMS_MAX_AGE_MS;
  return { user: !userFresh, programs: !programsFresh };
}

export const REFETCH_ALL: RefetchPlan = { user: true, programs: true };
