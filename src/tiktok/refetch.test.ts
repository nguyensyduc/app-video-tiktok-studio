import { PROGRAMS_MAX_AGE_MS, USER_MAX_AGE_MS, planRefetch } from './refetch';

const NOW = 1_800_000_000_000;
const acc = { username: 'kenh', nickname: 'Kênh', userCheckedAt: NOW - 1000 };
const active = { program: { status: 'active' as const, checkedAt: NOW - 1000 } };

describe('planRefetch', () => {
  it('tài khoản mới / chưa có dữ liệu → đọc lại hết', () => {
    expect(planRefetch(undefined, undefined, NOW)).toEqual({ user: true, programs: true });
    expect(planRefetch({}, {}, NOW)).toEqual({ user: true, programs: true });
  });
  it('vừa đọc xong, chương trình đang hoạt động → bỏ cả hai', () => {
    expect(planRefetch(acc, active, NOW)).toEqual({ user: false, programs: false });
  });
  it('thông tin kênh quá hạn, thiếu tên, hoặc chưa từng ghi mốc → đọc lại user', () => {
    expect(planRefetch({ ...acc, userCheckedAt: NOW - USER_MAX_AGE_MS }, active, NOW).user).toBe(true);
    expect(planRefetch({ ...acc, nickname: undefined }, active, NOW).user).toBe(true);
    expect(planRefetch({ username: 'kenh', nickname: 'Kênh' }, active, NOW).user).toBe(true);
  });
  it('chương trình quá hạn hoặc không ở trạng thái hoạt động → đọc lại all_programs', () => {
    expect(planRefetch(acc, { program: { status: 'active', checkedAt: NOW - PROGRAMS_MAX_AGE_MS } }, NOW).programs).toBe(true);
    for (const status of ['restricted', 'can_apply', 'ineligible', 'unknown'] as const) {
      expect(planRefetch(acc, { program: { status, checkedAt: NOW - 1000 } }, NOW).programs).toBe(true);
    }
  });
});
