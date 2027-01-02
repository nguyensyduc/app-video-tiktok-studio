import type { ParsedStudio } from '../core';
import type { DirectRefresh } from './studioDirect';

/** Luồng làm mới: gọi thẳng trước, hiện số dần, mở trang ở nền (keep) – mọi lối ra mạng được mock */
const mockRefreshDirect = jest.fn();
const mockRememberTemplates = jest.fn((..._a: unknown[]) => Promise.resolve());
const mockApplyProxy = jest.fn((..._a: unknown[]) => Promise.resolve());
const mockRemoveStore = jest.fn((..._a: unknown[]) => Promise.resolve());

jest.mock('./studioDirect', () => ({
  refreshDirect: (...a: unknown[]) => mockRefreshDirect(...a),
  rememberStudioTemplates: (...a: unknown[]) => mockRememberTemplates(...a),
}));
jest.mock('./native', () => ({
  applyProxy: (...a: unknown[]) => mockApplyProxy(...a),
  removeStore: (...a: unknown[]) => mockRemoveStore(...a),
  storeIdOf: (id: string) => `store-${id}`,
  hasSession: () => Promise.resolve(true),
  setProxyPassword: () => Promise.resolve(),
  multiAccountSupported: true,
}));
jest.mock('./insight', () => ({ rememberInsightParams: () => Promise.resolve(), fetchVideoInsightDirect: () => Promise.resolve(null) }));
jest.mock('./earlyCheck', () => ({ checkPendingVideos: () => Promise.resolve(null) }));
jest.mock('./studioCache', () => ({ forgetStudioCache: () => Promise.resolve() }));
jest.mock('./thumbs', () => ({
  ...jest.requireActual('./thumbs'),
  pruneThumbs: () => Promise.resolve(),
}));

import { useTiktok } from './store';

const A = 'aaaaaaaaaaaa';
const B = 'bbbbbbbbbbbb';
const P = 'cccccccccccc';
const INCOME: ParsedStudio = { daily: [{ date: '2026-12-30', revenue: 2 }] };
const ok = (stale: boolean): DirectRefresh => ({ parsed: INCOME, postsDone: false, responses: 1, ms: 1, timeline: '', stale });
const page = { kind: 'ok' as const, parsed: { daily: [] }, responses: 0, avatarUrls: [], postsDone: false, insightParams: null, studioUrls: ['u'], ms: 1, timeline: '' };
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const st = () => useTiktok.getState();
const acc = (id: string) => ({ id, label: id, status: 'ok' as const, pages: [], proxyId: P });

beforeEach(() => {
  jest.clearAllMocks();
  mockApplyProxy.mockResolvedValue(undefined);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  useTiktok.setState({
    state: {
      version: 1,
      debugCapture: false,
      accounts: [acc(A), acc(B)],
      proxies: [{ id: P, type: 'http', host: 'h', port: 1, hasPassword: false }],
      data: {},
    },
    busy: {},
    active: [],
    queue: [],
    refetch: {},
    keep: null,
    studio: null,
    videoFetch: null,
  });
});
/** Dọn hàng đợi nền (biến trong store) giữa các test */
afterEach(async () => {
  for (let i = 0; i < 5 && (await flush(), st().keep); i++) st().finishKeep(st().keep!, { kind: 'error', message: '', ms: 0, timeline: '' });
});

it('số đọc giữa chừng hiện ngay khi tài khoản vẫn đang làm mới, chưa ghi "cập nhật lúc"', async () => {
  let finish: (r: DirectRefresh) => void = () => {};
  mockRefreshDirect.mockImplementation((_i, _p, _v, deps) => {
    deps.onPartial(INCOME);
    return new Promise((r) => (finish = r));
  });
  st().refresh(A);
  await flush();
  expect(st().state!.data[A].daily).toEqual(INCOME.daily);
  expect(st().busy[A]).toBe('Đang đọc danh sách video…');
  expect(st().state!.accounts[0].lastRefreshAt).toBeUndefined();
  finish(ok(false));
  await flush();
  expect(st().busy[A]).toBeUndefined();
  expect(st().state!.accounts[0].lastRefreshAt).toBeGreaterThan(0);
  expect(st().keep).toBeNull();
});

it('mẫu cũ: xong và hết bận rồi mới mở trang ở nền, gắn proxy trước, không phải WebView chờ (active)', async () => {
  mockRefreshDirect.mockResolvedValue(ok(true));
  st().refresh(A);
  await flush();
  expect([st().keep, st().active, st().busy]).toEqual([A, [], {}]);
  expect(mockApplyProxy).toHaveBeenCalledTimes(2);
  expect(mockApplyProxy).toHaveBeenLastCalledWith(`store-${A}`, expect.objectContaining({ host: 'h' }));
  st().finishKeep(A, page);
  await flush();
  expect(mockRememberTemplates).toHaveBeenLastCalledWith(A, ['u']);
  expect(st().keep).toBeNull();
  expect(st().state!.data[A].daily).toEqual(INCOME.daily);
});

it('gắn proxy lỗi → không mở trang ở nền', async () => {
  mockRefreshDirect.mockResolvedValue(ok(true));
  mockApplyProxy.mockResolvedValueOnce(undefined).mockRejectedValue(new Error('x'));
  st().refresh(A);
  await flush();
  expect(st().keep).toBeNull();
  expect(st().state!.accounts[0].status).toBe('ok');
});

it('nhiều tài khoản → mở nền lần lượt từng tài khoản', async () => {
  mockRefreshDirect.mockResolvedValue(ok(true));
  st().refreshAll();
  await flush();
  const first = st().keep!;
  expect([A, B]).toContain(first);
  st().finishKeep(first, page);
  await flush();
  expect(st().keep).toBe(first === A ? B : A);
});

it('người dùng mở Studio / làm mới tài khoản đang mở nền → dừng trang nền', async () => {
  mockRefreshDirect.mockResolvedValue(ok(true));
  st().refresh(A);
  await flush();
  st().openStudio(A);
  await flush();
  expect([st().keep, st().studio]).toEqual([null, A]);
  useTiktok.setState({ studio: null, busy: {} });

  st().refresh(A);
  await flush();
  expect(st().keep).toBe(A);
  let finish: (r: DirectRefresh) => void = () => {};
  mockRefreshDirect.mockReturnValue(new Promise((done) => (finish = done)));
  st().refresh(A);
  expect(st().keep).toBeNull();
  await flush();
  finish(ok(false));
  await flush();
  expect(st().busy).toEqual({});
});

it('xoá tài khoản đang mở nền → đóng WebView trước, chờ rồi mới xoá kho', async () => {
  mockRefreshDirect.mockResolvedValue(ok(true));
  st().refresh(A);
  await flush();
  expect(st().keep).toBe(A);
  jest.useFakeTimers();
  try {
    const done = st().remove(A);
    expect(st().keep).toBeNull();
    await flush();
    expect(mockRemoveStore).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1500);
    await done;
    expect(mockRemoveStore).toHaveBeenCalledWith(A);
  } finally {
    jest.useRealTimers();
  }
});

it('trang nền lỗi → không báo lỗi; bị chuyển sang đăng nhập → hết phiên', async () => {
  mockRefreshDirect.mockResolvedValue(ok(true));
  st().refresh(B);
  await flush();
  expect(st().keep).toBe(B);
  st().finishKeep(B, { kind: 'error', message: 'x', ms: 1, timeline: '' });
  expect(st().state!.accounts[1].status).toBe('ok');
  st().refresh(B);
  await flush();
  expect(st().keep).toBe(B);
  st().finishKeep(B, { kind: 'expired', ms: 1 });
  expect(st().state!.accounts[1].status).toBe('expired');
});

it('gọi thẳng không được → mở trang như cũ', async () => {
  mockRefreshDirect.mockResolvedValue(null);
  st().refresh(B);
  await flush();
  expect([st().active, st().keep]).toEqual([[B], null]);
});
