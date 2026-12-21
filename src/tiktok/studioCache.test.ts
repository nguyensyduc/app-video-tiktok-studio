import { forgetStudioCache, resetStudioCacheMemory, studioCacheFor, updateStudioCache } from './studioCache';

/** Keychain giả: accountId → chuỗi JSON */
const mockKeychain = new Map<string, string>();
jest.mock('react-native', () => ({
  NativeModules: {
    TTDataStore: {
      getStudioParams: jest.fn((id: string) => Promise.resolve(mockKeychain.get(id) ?? null)),
      setStudioParams: jest.fn((id: string, json: string | null) => {
        if (json) mockKeychain.set(id, json);
        else mockKeychain.delete(id);
        return Promise.resolve(true);
      }),
    },
  },
  Platform: { OS: 'ios', Version: '17.5' },
}));

const ACC = 'aaaaaaaaaaaa';
const TEMPLATES = { analytics: [['aid', '1988'], ['device_id', '123']] as [string, string][] };

describe('studioCache', () => {
  beforeEach(() => {
    mockKeychain.clear();
    resetStudioCacheMemory();
  });

  it('lưu Keychain – mở lại app (bộ nhớ trống) vẫn đọc được', async () => {
    await updateStudioCache(ACC, (c) => ({ ...c, templates: TEMPLATES, pageAt: 5 }));
    resetStudioCacheMemory();
    expect(await studioCacheFor(ACC)).toEqual({ templates: TEMPLATES, pageAt: 5 });
  });

  it('sau khi mở lại app, cập nhật một phần không làm mất phần đã lưu', async () => {
    await updateStudioCache(ACC, (c) => ({ ...c, templates: TEMPLATES, pageAt: 5 }));
    resetStudioCacheMemory();
    await updateStudioCache(ACC, (c) => ({ ...c, insight: { aid: '1988' } }));
    resetStudioCacheMemory();
    expect(await studioCacheFor(ACC)).toEqual({ templates: TEMPLATES, pageAt: 5, insight: { aid: '1988' } });
  });

  it('hết phiên / xoá tài khoản → xoá cả Keychain', async () => {
    await updateStudioCache(ACC, (c) => ({ ...c, pageAt: 5 }));
    await forgetStudioCache(ACC);
    expect(mockKeychain.has(ACC)).toBe(false);
    resetStudioCacheMemory();
    expect(await studioCacheFor(ACC)).toEqual({});
  });

  it('dữ liệu Keychain hỏng / sai dạng → bỏ qua', async () => {
    mockKeychain.set(ACC, '{không phải JSON');
    expect(await studioCacheFor(ACC)).toEqual({});
    resetStudioCacheMemory();
    mockKeychain.set(ACC, JSON.stringify({ pageAt: 'x' }));
    expect(await studioCacheFor(ACC)).toEqual({});
  });
});
