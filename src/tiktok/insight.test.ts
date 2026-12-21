import { VIDEO_INSIGHT_TYPES } from '../core';
import { fetchVideoInsightDirect, insightParamsFor, insightParamsOf, rememberInsightParams, videoInsightUrl } from './insight';
import { resetStudioCacheMemory } from './studioCache';

jest.mock('react-native', () => ({
  NativeModules: { TTDataStore: { studioGet: jest.fn() } },
  Platform: { OS: 'ios', Version: '17.5' },
}));
const mockNative = jest.requireMock('react-native').NativeModules.TTDataStore as { studioGet: jest.Mock };

const PAGE =
  'https://www.tiktok.com/tiktok/v1/creator/m10n_center/reward_analytics?locale=vi-VN&aid=1988&priority_region=&region=VN' +
  '&tz_name=Asia%2FSaigon&app_name=tiktok_creator_center&device_id=123&browser_version=5.0%20(Macintosh)&msToken=SECRET&X-Bogus=SIG';

describe('insightParamsOf', () => {
  it('lấy tham số chung từ URL đầu tiên có aid + device_id, bỏ token / chữ ký', () => {
    const p = insightParamsOf(['https://www.tiktok.com/tiktokstudio/api/web/user?aid=1988', PAGE]);
    expect(p).toEqual({
      locale: 'vi-VN',
      aid: '1988',
      region: 'VN',
      tz_name: 'Asia/Saigon',
      app_name: 'tiktok_creator_center',
      device_id: '123',
      browser_version: '5.0 (Macintosh)',
    });
  });

  it('không có URL phù hợp → null', () => {
    expect(insightParamsOf(['https://example.com/?aid=1&device_id=2', 'không phải URL'])).toBeNull();
  });
});

describe('videoInsightUrl', () => {
  it('tham số theo thứ tự trang gửi, rồi tz_offset và đủ loại số liệu của video', () => {
    const u = videoInsightUrl({ device_id: '123', aid: '1988', locale: 'vi-VN' }, '42', '25200');
    expect(u.startsWith('https://www.tiktok.com/aweme/v2/data/insight/?locale=vi-VN&aid=1988&device_id=123&tz_offset=25200&type_requests=')).toBe(true);
    const types = JSON.parse(decodeURIComponent(u.split('type_requests=')[1]));
    expect(types).toEqual(VIDEO_INSIGHT_TYPES.map((t) => ({ insigh_type: t, aweme_id: '42' })));
  });
});

describe('fetchVideoInsightDirect', () => {
  const ACC = 'aaaaaaaaaaaa';
  beforeEach(() => {
    resetStudioCacheMemory();
    mockNative.studioGet.mockReset();
  });

  it('chưa có tham số → không gọi', async () => {
    expect(await fetchVideoInsightDirect('bbbbbbbbbbbb', '42', true)).toBeNull();
    expect(mockNative.studioGet).not.toHaveBeenCalled();
  });

  it('gọi qua native với kho của tài khoản, bắt buộc proxy, Referer là trang video', async () => {
    await rememberInsightParams(ACC, { aid: '1988', device_id: '123' });
    mockNative.studioGet.mockResolvedValue({
      status: 200,
      body: JSON.stringify({ status_code: 0, video_info: { statistics: { play_count: 5, digg_count: 1 } } }),
    });
    expect(await fetchVideoInsightDirect(ACC, '42', true)).toEqual({ plays: 5, likes: 1 });
    const [url, store, ua, referer, requireProxy] = mockNative.studioGet.mock.calls[0];
    expect(url).toContain('/aweme/v2/data/insight/?aid=1988&device_id=123');
    expect(store).toBe(`00000000-0000-4000-8000-${ACC}`);
    expect(ua).toContain('Safari');
    expect(referer).toBe('https://www.tiktok.com/tiktokstudio/analytics/42');
    expect(requireProxy).toBe(true);
  });

  it('không có số (thiếu tham số / lỗi) → null và bỏ tham số cũ', async () => {
    await rememberInsightParams(ACC, { aid: '1988', device_id: '123' });
    mockNative.studioGet.mockResolvedValue({ status: 200, body: JSON.stringify({ status_code: 0, video_rewards_data: { status: 2 } }) });
    expect(await fetchVideoInsightDirect(ACC, '42', true)).toBeNull();
    expect(await insightParamsFor(ACC)).toBeUndefined();
  });

  it('native từ chối vì kho chưa gắn proxy → ném lỗi (không chuyển sang cách khác)', async () => {
    await rememberInsightParams(ACC, { aid: '1988', device_id: '123' });
    mockNative.studioGet.mockRejectedValue(Object.assign(new Error('Kho chưa gắn proxy'), { code: 'proxy' }));
    await expect(fetchVideoInsightDirect(ACC, '42', true)).rejects.toThrow('proxy');
  });

  it('lỗi mạng khác → null (thử trang video)', async () => {
    await rememberInsightParams(ACC, { aid: '1988', device_id: '123' });
    mockNative.studioGet.mockRejectedValue(new Error('timed out'));
    expect(await fetchVideoInsightDirect(ACC, '42', true)).toBeNull();
  });
});
