import type { ParsedStudio } from '../core';
import { rememberInsightParams } from './insight';
import { MONETIZATION } from './scripts';
import { forgetStudioCache, resetStudioCacheMemory } from './studioCache';
import {
  CONTENT_PAGE,
  PAGE_MAX_AGE_MS,
  nextPostsCursor,
  POSTS_LIST_BODY,
  postsListBody,
  postsListUrl,
  refreshDirect,
  rememberStudioTemplates,
  studioTemplatesOf,
  studioUrl,
} from './studioDirect';

jest.mock('react-native', () => ({
  NativeModules: { TTDataStore: { studioGet: jest.fn(), studioPost: jest.fn() } },
  Platform: { OS: 'ios', Version: '17.5' },
}));
const mockNative = jest.requireMock('react-native').NativeModules.TTDataStore as { studioGet: jest.Mock; studioPost: jest.Mock };

const BASE = 'https://www.tiktok.com/tiktok/v1/creator/m10n_center';
const COMMON = 'aid=1988&app_name=tiktok_creator_center&device_id=123&odinId=9&locale=vi-VN';
const FILTER = '{"video_analytics_display_time_range":1,"video_analytics_programs":["M10N_PROGRAM_UNSPECIFIED",0]}';
const PAGE_URLS = [
  `${BASE}/reward_analytics`,
  `${BASE}/reward_analytics?${COMMON}&msToken=SECRET&X-Bogus=SIG`,
  `${BASE}/all_programs?${COMMON}&scene=1`,
  `${BASE}/reward_analytics_per_post?${COMMON}&video_analytics_filter=${FILTER.replace(/[{"]/g, encodeURIComponent)}&page=0`,
  'https://www.tiktok.com/tiktokstudio/api/web/user?needIsVerified&needProfileBio',
  'https://www.tiktok.com/tiktokstudio/api/web/user',
  'https://www.tiktok.com/aweme/v2/data/insight/?aid=1988&locale=vi-VN&type_requests=[]',
];

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 21, 5);
const noWait = () => Promise.resolve();
const plan = (o: Partial<{ user: boolean; programs: boolean; postsSince: number }> = {}) => ({
  user: false,
  programs: false,
  postsSince: NOW - 45 * DAY,
  postsFull: true,
  ...o,
});

describe('studioTemplatesOf', () => {
  it('giữ URL nhiều tham số nhất của mỗi API, bỏ token / chữ ký', () => {
    const t = studioTemplatesOf(PAGE_URLS)!;
    expect(t.analytics).toEqual([
      ['aid', '1988'],
      ['app_name', 'tiktok_creator_center'],
      ['device_id', '123'],
      ['odinId', '9'],
      ['locale', 'vi-VN'],
    ]);
    expect(t.user).toEqual([
      ['needIsVerified', ''],
      ['needProfileBio', ''],
    ]);
    expect(t.posts?.find(([k]) => k === 'video_analytics_filter')?.[1]).toBe(FILTER);
    expect(JSON.stringify(t)).not.toMatch(/SECRET|SIG/);
  });

  it('chưa có API doanh thu kèm device_id → null', () => {
    expect(studioTemplatesOf([`${BASE}/reward_analytics?aid=1988`, 'không phải URL'])).toBeNull();
  });
});

describe('studioUrl', () => {
  it('mã hoá cả [ ] trong bộ lọc (để nguyên thì TikTok trả "Invalid parameters")', () => {
    const u = studioUrl('/x', [['video_analytics_filter', FILTER]]);
    expect(u).not.toMatch(/[[\]{}"]/);
    expect(decodeURIComponent(u.split('=')[1])).toBe(FILTER);
  });
});

describe('refreshDirect', () => {
  const ID = 'acc1';
  const video = (daysAgo: number) => ({ video_id_str: String(daysAgo), publish_date_unix_time: Math.floor((NOW - daysAgo * DAY) / 1000), video_analytics_programs: [{ program_name: 'Creator Rewards' }] });
  let pages: Record<string, unknown>;
  const reply = (url: string) => {
    const path = url.split('?')[0].replace('https://www.tiktok.com', '');
    const page = /[?&]page=(\d+)/.exec(url)?.[1];
    const body =
      path.endsWith('reward_analytics_per_post') ? pages[page ?? '0'] :
      path.endsWith('reward_analytics') ? { status_code: 0, daily_estimated_income: [] } :
      path.endsWith('all_programs') ? { status_code: 0 } :
      path.endsWith('/user') ? { statusCode: 0, 'tt-csrf-token': 'tok_1' } :
      { status_code: 0, vv_history: [] };
    return Promise.resolve({ status: 200, body: JSON.stringify(body ?? { status_code: 5 }) });
  };
  const calls = () => mockNative.studioGet.mock.calls.map((c) => String(c[0]).split('?')[0].replace(/.*\//, ''));

  beforeEach(async () => {
    resetStudioCacheMemory();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    mockNative.studioGet.mockReset();
    mockNative.studioGet.mockImplementation(reply);
    mockNative.studioPost.mockReset();
    mockNative.studioPost.mockResolvedValue({ status: 200, body: JSON.stringify({ status_code: 0, item_list: [], has_more: true }) });
    pages = {
      '0': { status_code: 0, has_more: true, video_analytics_video_list: [video(1), video(2)] },
      '2': { status_code: 0, has_more: true, video_analytics_video_list: [video(40), video(50)] },
    };
    await rememberStudioTemplates(ID, PAGE_URLS, NOW - 3_600_000);
    await rememberInsightParams(ID, { aid: '1988', device_id: '123', locale: 'vi-VN' });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    resetStudioCacheMemory();
  });

  it('chưa mở trang lần nào (không có mẫu URL) → null, không gọi gì', async () => {
    await forgetStudioCache(ID);
    expect(await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait })).toBeNull();
    expect(mockNative.studioGet).not.toHaveBeenCalled();
  });

  const INCOME = { status_code: 0, daily_estimated_income: [{ time: NOW / 1000, money: { units: '1', nanos: 500000000, currency: { code: 'USD' } } }] };
  const VIEWS = { status_code: 0, vv_history: Array.from({ length: 31 }, () => ({ status: 0, value: 10 })) };
  /** Như reply, nhưng doanh thu / lượt xem có số */
  const replyWithData = (url: string) =>
    /reward_analytics\?/.test(url) ? Promise.resolve({ status: 200, body: JSON.stringify(INCOME) }) :
    url.includes('/data/insight/') ? Promise.resolve({ status: 200, body: JSON.stringify(VIEWS) }) :
    reply(url);

  it('mở trang chưa quá PAGE_MAX_AGE_MS → stale false', async () => {
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(r!.stale).toBe(false);
  });

  it('mở trang đã quá PAGE_MAX_AGE_MS → vẫn gọi thẳng, stale true (store mở trang ở nền)', async () => {
    await rememberStudioTemplates(ID, PAGE_URLS, NOW - PAGE_MAX_AGE_MS - 1);
    mockNative.studioGet.mockImplementation(replyWithData);
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(r!.stale).toBe(true);
    expect(r!.parsed.daily).toHaveLength(1);
  });

  it('mẫu cũ mà TikTok trả khung rỗng không báo lỗi → null (làm mới bằng trang)', async () => {
    await rememberStudioTemplates(ID, PAGE_URLS, NOW - PAGE_MAX_AGE_MS - 1);
    expect(await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait })).toBeNull();
  });

  it('onPartial: báo doanh thu / lượt xem khi danh sách video chưa xong, không báo từng phần danh sách video', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    mockNative.studioGet.mockImplementation((url: string) =>
      url.includes('reward_analytics_per_post') ? gate.then(() => reply(url)) : replyWithData(url),
    );
    const partials: ParsedStudio[] = [];
    const done = refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait, onPartial: (x) => partials.push(x) });
    await new Promise((r) => setTimeout(r, 20));
    expect(partials.some((x) => x.daily.length === 1)).toBe(true);
    expect(partials.some((x) => x.views?.length === 31)).toBe(true);
    release();
    expect((await done)!.parsed.videos).toHaveLength(4);
    expect(partials).toHaveLength(2);
    expect(partials.every((x) => !x.videos && !x.punished && !x.posts && !x.postsScan)).toBe(true);
  });

  it('lần này cần API user mà trang chưa gọi → null', async () => {
    await rememberStudioTemplates(ID, PAGE_URLS.filter((u) => !u.includes('/user')), NOW - 1000);
    expect(await refreshDirect(ID, plan({ user: true }), true, { now: () => NOW, wait: noWait })).toBeNull();
  });

  it('đọc doanh thu, lượt xem, video tới mốc postsSince qua native (proxy của kho), Referer là trang Monetization', async () => {
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(r).not.toBeNull();
    expect(r!.postsDone).toBe(true);
    // user: lấy tt-csrf-token cho danh sách bài đăng (lần đầu của lần chạy app)
    expect(calls().sort()).toEqual(['', 'reward_analytics', 'reward_analytics_per_post', 'reward_analytics_per_post', 'user'].sort());
    for (const [url, , ua, referer, requireProxy] of mockNative.studioGet.mock.calls) {
      expect(String(url)).not.toMatch(/msToken|X-Bogus/);
      expect(ua).toMatch(/Macintosh/);
      expect(referer).toBe(MONETIZATION);
      expect(requireProxy).toBe(true);
    }
    const views = mockNative.studioGet.mock.calls.map((c) => String(c[0])).find((u) => u.includes('/data/insight/'))!;
    expect(JSON.parse(decodeURIComponent(views.split('type_requests=')[1]))).toEqual([{ insigh_type: 'vv_history', days: 31, end_days: 1 }]);
    expect(r!.responses).toBe(6);
  });

  it('POST danh sách bài đăng qua native (proxy của kho) với tt-csrf-token của API user, token giữ cho lần sau', async () => {
    mockNative.studioPost.mockResolvedValue({
      status: 200,
      body: JSON.stringify({ status_code: 0, item_list: [{ item_id: '777', desc: 'Mới', post_time: Math.floor(NOW / 1000) - 60, play_count: 5 }] }),
    });
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(mockNative.studioPost).toHaveBeenCalledTimes(1);
    const [url, body, csrf, storeId, ua, referer, requireProxy] = mockNative.studioPost.mock.calls[0];
    expect(url).toBe(postsListUrl(studioTemplatesOf(PAGE_URLS)));
    expect(String(url)).toMatch(/^https:\/\/www\.tiktok\.com\/tiktok\/creator\/manage\/item_list\/v1\/\?.*device_id=123/);
    expect(String(url)).not.toMatch(/msToken|X-Bogus/);
    expect(body).toBe(POSTS_LIST_BODY);
    expect(JSON.parse(body).query.sort_orders).toEqual([{ field_name: 'post_time', order: 2 }]);
    expect([csrf, storeId, referer, requireProxy]).toEqual(['tok_1', '00000000-0000-4000-8000-acc1', CONTENT_PAGE, true]);
    expect(ua).toMatch(/Macintosh/);
    expect(r!.parsed.posts).toEqual([{ id: '777', title: 'Mới', publishedAt: (Math.floor(NOW / 1000) - 60) * 1000, views: 5 }]);

    mockNative.studioGet.mockClear();
    await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(calls()).not.toContain('user');
    expect(mockNative.studioPost.mock.calls[1][2]).toBe('tok_1');
  });

  it('đọc các trang bài đăng tiếp theo theo cursor, tới video đăng trước postsSince thì dừng', async () => {
    const item = (id: string, daysAgo: number) => ({ item_id: id, desc: id, post_time: String(Math.floor((NOW - daysAgo * DAY) / 1000)) });
    const replies: Record<number, unknown> = {
      0: { status_code: 0, has_more: true, cursor: 20, item_list: [item('1', 1), item('2', 10)] },
      20: { status_code: 0, has_more: true, cursor: 40, item_list: [item('3', 20), item('4', 50)] }, // 50 ngày < mốc 45 ngày
      40: { status_code: 0, has_more: true, cursor: 60, item_list: [item('5', 60)] },
    };
    mockNative.studioPost.mockImplementation((_u: string, body: string) =>
      Promise.resolve({ status: 200, body: JSON.stringify(replies[JSON.parse(body).cursor]) }),
    );
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(mockNative.studioPost.mock.calls.map((c) => JSON.parse(c[1]).cursor)).toEqual([0, 20]);
    expect(mockNative.studioPost.mock.calls[1][1]).toBe(postsListBody(20));
    expect(r!.parsed.posts?.map((p) => p.id)).toEqual(['1', '2', '3', '4']);
  });

  it('trang bài đăng sau lỗi → giữ các trang đã đọc, không bỏ token', async () => {
    mockNative.studioPost
      .mockResolvedValueOnce({
        status: 200,
        body: JSON.stringify({ status_code: 0, has_more: true, cursor: 20, item_list: [{ item_id: '1', post_time: Math.floor(NOW / 1000) - 60 }] }),
      })
      .mockResolvedValueOnce({ status: 500, body: '' });
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(mockNative.studioPost).toHaveBeenCalledTimes(2);
    expect(r!.parsed.posts?.map((p) => p.id)).toEqual(['1']);
    mockNative.studioGet.mockClear();
    await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(calls()).not.toContain('user');
  });

  it('danh sách bài đăng lỗi → vẫn ok (thiếu bài đăng mới), lần sau lấy lại token', async () => {
    mockNative.studioPost.mockResolvedValue({ status: 200, body: '{"status_code":8}' });
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(r).not.toBeNull();
    expect(r!.parsed.posts).toBeUndefined();
    mockNative.studioGet.mockClear();
    await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(calls()).toContain('user');
  });

  it('API user (chỉ để lấy token) lỗi → vẫn ok, không POST', async () => {
    mockNative.studioGet.mockImplementation((url: string) =>
      url.includes('/user') ? Promise.resolve({ status: 500, body: '' }) : reply(url),
    );
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(r).not.toBeNull();
    expect(mockNative.studioPost).not.toHaveBeenCalled();
  });

  it('POST bị native từ chối vì kho chưa gắn proxy → ném lỗi', async () => {
    mockNative.studioPost.mockRejectedValue(Object.assign(new Error('Kho chưa gắn proxy'), { code: 'proxy' }));
    await expect(refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait })).rejects.toThrow(/proxy/);
  });

  it('gọi user / all_programs khi plan cần', async () => {
    await refreshDirect(ID, plan({ user: true, programs: true }), true, { now: () => NOW, wait: noWait });
    expect(calls()).toEqual(expect.arrayContaining(['user', 'all_programs']));
  });

  it('mẫu URL lưu lúc trang đang ở trang 4 → vẫn đọc từ trang đầu (video mới nhất), rồi trang 2', async () => {
    const urls = PAGE_URLS.map((u) => u.replace(/page=0$/, 'page=4'));
    await rememberStudioTemplates(ID, urls, NOW - 3_600_000);
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    const pagesRead = mockNative.studioGet.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes('reward_analytics_per_post'))
      .map((u) => /[?&]page=(\d+)/.exec(u)?.[1]);
    expect(pagesRead).toEqual(['0', '2']);
    expect(r!.postsDone).toBe(true);
  });

  it('hết video (has_more false) ở trang đầu → không đọc trang 2', async () => {
    pages['0'] = { status_code: 0, has_more: false, video_analytics_video_list: [video(1)] };
    const r = await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait });
    expect(r!.postsDone).toBe(true);
    expect(calls().filter((c) => c === 'reward_analytics_per_post')).toHaveLength(1);
  });

  it('trang video sau lỗi → vẫn ok nhưng postsDone false', async () => {
    delete pages['2'];
    const r = await refreshDirect(ID, plan({ postsSince: NOW - 400 * DAY }), true, { now: () => NOW, wait: noWait });
    expect(r).not.toBeNull();
    expect(r!.postsDone).toBe(false);
  });

  it('TikTok trả lỗi (vd. hết phiên) ở API chính → null để làm mới bằng trang', async () => {
    mockNative.studioGet.mockImplementation((url: string) =>
      /reward_analytics\?/.test(url) ? Promise.resolve({ status: 200, body: '{"status_code":8}' }) : reply(url),
    );
    expect(await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait })).toBeNull();
  });

  it('native từ chối vì kho chưa gắn proxy → ném lỗi (không thử cách khác)', async () => {
    mockNative.studioGet.mockRejectedValue(Object.assign(new Error('Kho chưa gắn proxy'), { code: 'proxy' }));
    await expect(refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait })).rejects.toThrow(/proxy/);
  });

  it('lỗi mạng khác → null', async () => {
    mockNative.studioGet.mockRejectedValue(new Error('timed out'));
    expect(await refreshDirect(ID, plan(), true, { now: () => NOW, wait: noWait })).toBeNull();
  });
});

describe('nextPostsCursor', () => {
  const sec = (ms: number) => Math.floor(ms / 1000);
  const since = NOW - 45 * DAY;
  it('cursor trang sau khi còn video và chưa tới mốc; dừng khi hết / tới mốc / thiếu cursor', () => {
    const list = [{ post_time: String(sec(NOW - DAY)) }];
    expect(nextPostsCursor({ has_more: true, cursor: 20, item_list: list }, since)).toBe(20);
    expect(nextPostsCursor({ has_more: true, cursor: '40', item_list: list }, since)).toBe(40);
    expect(nextPostsCursor({ has_more: false, cursor: 20, item_list: list }, since)).toBeNull();
    expect(nextPostsCursor({ has_more: true, cursor: 20, item_list: [] }, since)).toBeNull();
    expect(nextPostsCursor({ has_more: true, item_list: list }, since)).toBeNull();
    expect(nextPostsCursor({ has_more: true, cursor: 20, item_list: [{ post_time: sec(NOW - 46 * DAY) }] }, since)).toBeNull();
  });
});
