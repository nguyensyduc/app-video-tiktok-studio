import { fullPostsSince, POSTS_FULL_MAX_AGE_MS, PROGRAMS_MAX_AGE_MS, planRefetch, shortPostsSince, USER_MAX_AGE_MS } from './refetch';

const NOW = 1_800_000_000_000;
const acc = { username: 'kenh', nickname: 'Kênh', userCheckedAt: NOW - 1000 };
const active = { program: { status: 'active' as const, checkedAt: NOW - 1000 } };

describe('planRefetch', () => {
  it('tài khoản mới / chưa có dữ liệu → đọc lại hết', () => {
    expect(planRefetch(undefined, undefined, NOW)).toMatchObject({ user: true, programs: true });
    expect(planRefetch({}, {}, NOW)).toMatchObject({ user: true, programs: true });
  });
  it('vừa đọc xong, chương trình đang hoạt động → bỏ cả hai', () => {
    expect(planRefetch(acc, active, NOW)).toMatchObject({ user: false, programs: false });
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

describe('planRefetch – danh sách video đọc lùi tới đâu', () => {
  const at = (iso: string) => new Date(iso).getTime();

  it('chưa từng đọc đủ, hoặc lần đọc đủ đã quá 1 ngày → đọc tới đầu tháng trước', () => {
    expect(planRefetch(acc, active, NOW)).toMatchObject({ postsSince: fullPostsSince(NOW), postsFull: true });
    const old = { ...active, postsFullAt: NOW - POSTS_FULL_MAX_AGE_MS };
    expect(planRefetch(acc, old, NOW)).toMatchObject({ postsSince: fullPostsSince(NOW), postsFull: true });
  });

  it('vừa đọc đủ trong 1 ngày → chỉ tháng này (ít nhất 31 ngày)', () => {
    const fresh = { ...active, postsFullAt: NOW - 3_600_000 };
    expect(planRefetch(acc, fresh, NOW)).toMatchObject({ postsSince: shortPostsSince(NOW), postsFull: false });
  });

  it('mốc đọc đủ: đầu tháng trước, ít nhất 45 ngày', () => {
    expect(fullPostsSince(at('2026-12-21T12:00'))).toBe(at('2026-11-01T00:00'));
    expect(fullPostsSince(at('2026-12-05T12:00'))).toBe(at('2026-10-21T12:00')); // 45 ngày lùi xa hơn đầu tháng 11
  });

  it('mốc đọc ngắn: đầu tháng này, ít nhất 31 ngày (không trễ phát hiện video bị loại)', () => {
    expect(shortPostsSince(at('2026-12-21T12:00'))).toBe(at('2026-11-20T12:00'));
    expect(shortPostsSince(at('2026-12-31T23:00'))).toBe(at('2026-11-30T23:00'));
  });
});
