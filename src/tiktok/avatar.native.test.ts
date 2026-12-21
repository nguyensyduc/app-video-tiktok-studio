import { downloadAvatar } from './avatar';

jest.mock('react-native', () => ({
  NativeModules: { TTDataStore: { fetchAvatar: jest.fn() } },
  Platform: { OS: 'ios', Version: '17.5' },
}));
const mockNative = jest.requireMock('react-native').NativeModules.TTDataStore as { fetchAvatar: jest.Mock };

const URL_ = 'https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/abc~tplv-tiktokx-cropcenter:100:100.webp';

describe('downloadAvatar qua native', () => {
  beforeEach(() => mockNative.fetchAvatar.mockReset());

  it('báo native tài khoản có dùng proxy không (kho chưa gắn proxy thì native không tải)', async () => {
    mockNative.fetchAvatar.mockResolvedValue('data:image/jpeg;base64,AAA');
    expect(await downloadAvatar(URL_, 'store-1', true)).toBe('data:image/jpeg;base64,AAA');
    expect(mockNative.fetchAvatar).toHaveBeenCalledWith(URL_, 'store-1', expect.stringMatching(/Macintosh/), true);
  });

  it('native trả null (vd. kho chưa gắn proxy) → không có avatar', async () => {
    mockNative.fetchAvatar.mockResolvedValue(null);
    expect(await downloadAvatar(URL_, 'store-1', true)).toBeUndefined();
  });

  it('không phải link CDN của TikTok → không tải', async () => {
    expect(await downloadAvatar('https://example.com/a.jpg', 'store-1', true)).toBeUndefined();
    expect(mockNative.fetchAvatar).not.toHaveBeenCalled();
  });
});
