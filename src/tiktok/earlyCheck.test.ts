import { checkPendingVideos, videoRewardsUrl } from './earlyCheck';
import { forgetStudioCache, resetStudioCacheMemory } from './studioCache';
import { rememberStudioTemplates } from './studioDirect';

jest.mock('react-native', () => ({
  NativeModules: { TTDataStore: { studioGet: jest.fn() } },
  Platform: { OS: 'ios', Version: '17.5' },
}));
const mockNative = jest.requireMock('react-native').NativeModules.TTDataStore as { studioGet: jest.Mock };

const ID = 'acc1';
const NOW = Date.UTC(2026, 11, 23, 17);
const COMMON = 'aid=1988&app_name=tiktok_creator_center&device_id=123&locale=vi-VN';
const PAGE_URLS = [`https://www.tiktok.com/tiktok/v1/creator/m10n_center/reward_analytics?${COMMON}&msToken=SECRET`];
const noWait = () => Promise.resolve();
const body = (punished: boolean) =>
  JSON.stringify({
    status_code: 0,
    crp_analytics_data: { is_punished: punished },
    video_analytics_video_info: { video_analytics_programs: [{ m10n_program: 9, is_punished: punished }] },
  });

describe('checkPendingVideos (kiểm tra sớm bài đăng mới có bị loại chưa)', () => {
  beforeEach(async () => {
    resetStudioCacheMemory();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    mockNative.studioGet.mockReset();
    await rememberStudioTemplates(ID, PAGE_URLS, NOW - 3_600_000);
  });
  afterEach(() => jest.restoreAllMocks());

  it('URL như trang thu nhập của video: tham số chung + video_id + 365 ngày tới bây giờ (giây)', () => {
    const u = new URL(videoRewardsUrl([['aid', '1988'], ['video_id', 'x']], '77', 1_000_000_000));
    expect(u.pathname).toBe('/tiktok/v1/creator/m10n_center/video_reward_analytics');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      aid: '1988',
      video_id: '77',
      start_date: String(1_000_000_000 - 365 * 86_400),
      end_date: '1000000000',
    });
  });

  it('mỗi video một request qua native (proxy của kho), Referer là trang phân tích video; video lỗi thì bỏ qua', async () => {
    mockNative.studioGet.mockImplementation((url: string) =>
      url.includes('video_id=1&')
        ? Promise.resolve({ status: 200, body: body(true) })
        : url.includes('video_id=2&')
          ? Promise.resolve({ status: 500, body: '' })
          : Promise.resolve({ status: 200, body: body(false) }),
    );
    const r = await checkPendingVideos(ID, ['1', '2', '3'], true, { now: () => NOW, wait: noWait });
    expect(r).toEqual([
      { id: '1', punished: true },
      { id: '3', punished: false },
    ]);
    expect(mockNative.studioGet).toHaveBeenCalledTimes(3);
    for (const [url, storeId, ua, referer, requireProxy] of mockNative.studioGet.mock.calls) {
      expect(String(url)).toMatch(/device_id=123/);
      expect(String(url)).not.toMatch(/msToken/);
      expect(storeId).toBe('00000000-0000-4000-8000-acc1');
      expect(ua).toMatch(/Macintosh/);
      expect(referer).toMatch(/^https:\/\/www\.tiktok\.com\/tiktokstudio\/analytics\/\d$/);
      expect(requireProxy).toBe(true);
    }
  });

  it('chưa có mẫu URL → null, không gọi', async () => {
    await forgetStudioCache(ID);
    expect(await checkPendingVideos(ID, ['1'], true, { wait: noWait })).toBeNull();
    expect(mockNative.studioGet).not.toHaveBeenCalled();
  });

  it('native từ chối vì kho chưa gắn proxy → ném lỗi, dừng', async () => {
    mockNative.studioGet.mockRejectedValue(Object.assign(new Error('Kho chưa gắn proxy'), { code: 'proxy' }));
    await expect(checkPendingVideos(ID, ['1', '2'], true, { wait: noWait })).rejects.toThrow(/proxy/);
    expect(mockNative.studioGet).toHaveBeenCalledTimes(1);
  });

  it('stop() (vd. tài khoản bị xoá) → dừng giữa chừng', async () => {
    mockNative.studioGet.mockResolvedValue({ status: 200, body: body(false) });
    let n = 0;
    await checkPendingVideos(ID, ['1', '2', '3'], true, { wait: noWait, stop: () => ++n > 1 });
    expect(mockNative.studioGet).toHaveBeenCalledTimes(1);
  });
});
