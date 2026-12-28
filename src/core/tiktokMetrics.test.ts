
import {
  computeStats,
  mergeParsed,
  needsVideoInsight,
  MAX_VIDEO_CHECKS,
  shownRpm,
  PENDING_POST_DAYS,
  videosToCheck,
  videoStatusKey,
  revenueWindow,
  setVideoInsight,
  shiftDate,
  VIDEO_CHECK_MAX_AGE_MS,
  VIDEO_INSIGHT_MAX_AGE_MS,
  videoCounts,
  videoRpm,
  videosOfMonth,
  windowTotal,
  type ChannelData,
  type PostedVideo,
  type VideoStat,
} from './index';

const at = (s: string) => new Date(s).getTime();
const DAY = 86_400_000;
const empty: ChannelData = { daily: [], views: [], disqualified: [], videos: [] };

describe('computeStats', () => {
  const now = at('2026-12-07T12:00');
  const data: ChannelData = {
    ...empty,
    currency: 'USD',
    daily: [
      { date: '2026-11-29', revenue: 4 },
      { date: '2026-11-30', revenue: 6 },
      { date: '2026-12-01', revenue: 1.5 },
      { date: '2026-12-05', revenue: 2.5 },
    ],
    disqualified: [
      { id: '1', title: 'cũ', disqualifiedAt: at('2026-11-01T00:00') },
      { id: '2', title: 'mới', disqualifiedAt: at('2026-12-01T00:00') },
      { id: '3', title: 'vừa đủ 30 ngày', disqualifiedAt: now - 30 * DAY },
    ],
  };

  it('tổng tháng chỉ cộng ngày trong tháng đã chọn', () => {
    expect(computeStats(data, '2026-12', now)).toMatchObject({ monthRevenue: 4, monthDays: 2 });
    expect(computeStats(data, '2026-11', now)).toMatchObject({ monthRevenue: 10, monthDays: 2 });
    expect(computeStats(data, '2026-10', now)).toMatchObject({ monthRevenue: 0, monthDays: 0 });
  });

  it('5 ngày gần nhất tính cả hôm nay; ngày chưa có số là null', () => {
    const s = computeStats(data, '2026-12', now);
    expect(s.recent).toEqual([
      { date: '2026-12-03', revenue: null },
      { date: '2026-12-04', revenue: null },
      { date: '2026-12-05', revenue: 2.5 },
      { date: '2026-12-06', revenue: null },
      { date: '2026-12-07', revenue: null },
    ]);
    expect(s.recentTotal).toBe(2.5);
  });

  it('5 ngày qua ranh giới tháng, giữ ngày doanh thu 0', () => {
    const s = computeStats({ ...empty, daily: [{ date: '2026-11-29', revenue: 1 }, { date: '2026-11-30', revenue: 0 }] }, '2026-12', at('2026-12-02T09:00'));
    expect(s.recent.map((d) => [d.date, d.revenue])).toEqual([
      ['2026-11-28', null], ['2026-11-29', 1], ['2026-11-30', 0], ['2026-12-01', null], ['2026-12-02', null],
    ]);
  });

  it('ngày mới nhất có số liệu', () => {
    expect(computeStats(data, '2026-12', now).latest).toEqual({ date: '2026-12-05', revenue: 2.5 });
  });

  it('video lỗi: chỉ 30 ngày gần nhất theo ngày bị loại, mới nhất trước', () => {
    expect(computeStats(data, '2026-12', now).disqualified30d.map((v) => v.id)).toEqual(['2', '3']);
  });

  it('chưa có dữ liệu', () => {
    expect(computeStats(undefined, '2026-12', now)).toMatchObject({
      latest: null, recentTotal: 0, rpm: null, revenue30d: null, views30d: null, viewsTo: null, viewsDays: 0,
    });
  });
});

describe('view 30 ngày + RPM', () => {
  const now = at('2026-12-07T12:00');
  // lượt xem tới 05/12 (TikTok trễ) → khung 30 ngày: 06/11 .. 05/12
  const data: ChannelData = {
    ...empty,
    daily: [
      { date: '2026-11-05', revenue: 100 }, // ngoài khung
      { date: '2026-11-06', revenue: 1 },
      { date: '2026-12-05', revenue: 2 },
      { date: '2026-12-06', revenue: 50 }, // sau ngày cuối có lượt xem → ngoài khung
    ],
    views: [
      { date: '2026-11-05', views: 9999 }, // ngoài khung
      { date: '2026-11-06', views: 1000 },
      { date: '2026-11-20', views: 2000 },
      { date: '2026-12-05', views: 3000 },
    ],
  };

  it('khung 30 ngày kết thúc ở ngày mới nhất có lượt xem', () => {
    expect(computeStats(data, '2026-12', now)).toMatchObject({ views30d: 6000, viewsDays: 3, viewsTo: '2026-12-05' });
  });

  it('RPM = thu nhập ÷ view cùng khung × 1000', () => {
    // (1 + 2) / 6000 × 1000 = 0.5
    expect(computeStats(data, '2026-12', now)).toMatchObject({ revenue30d: 3, rpm: 0.5 });
  });

  it('shiftDate qua ranh giới tháng', () => {
    expect(shiftDate('2026-12-05', -29)).toBe('2026-11-06');
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('revenueWindow (xem các khung 5 ngày trước đó)', () => {
  const daily = [
    { date: '2026-11-27', revenue: 1 },
    { date: '2026-11-28', revenue: 0 },
    { date: '2026-12-01', revenue: 2.5 },
  ];

  it('khung kết thúc ở ngày bất kỳ, qua ranh giới tháng', () => {
    expect(revenueWindow(daily, '2026-12-02')).toEqual([
      { date: '2026-11-28', revenue: 0 },
      { date: '2026-11-29', revenue: null },
      { date: '2026-11-30', revenue: null },
      { date: '2026-12-01', revenue: 2.5 },
      { date: '2026-12-02', revenue: null },
    ]);
    expect(revenueWindow(daily, shiftDate('2026-12-02', -5)).map((d) => d.date)).toEqual([
      '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27',
    ]);
  });

  it('tổng bỏ qua ngày chưa có số', () => {
    expect(windowTotal(revenueWindow(daily, '2026-12-02'))).toBe(2.5);
  });
});

describe('mergeParsed', () => {
  const now = at('2026-12-07T12:00');

  it('gộp doanh thu theo ngày, ghi đè số mới', () => {
    const first = mergeParsed(undefined, { daily: [{ date: '2026-12-04', revenue: 1 }] }, now - 3600_000);
    const next = mergeParsed(first, {
      daily: [{ date: '2026-12-04', revenue: 1.2 }, { date: '2026-12-05', revenue: 2 }],
      currency: 'USD',
    }, now);
    expect(next.daily).toEqual([{ date: '2026-12-04', revenue: 1.2 }, { date: '2026-12-05', revenue: 2 }]);
    expect(next.currency).toBe('USD');
  });

  it('gộp lượt xem theo ngày', () => {
    const a = mergeParsed(undefined, { daily: [], views: [{ date: '2026-12-05', views: 10 }] }, now);
    const b = mergeParsed(a, { daily: [], views: [{ date: '2026-12-05', views: 12 }, { date: '2026-12-06', views: 5 }] }, now);
    expect(b.views).toEqual([{ date: '2026-12-05', views: 12 }, { date: '2026-12-06', views: 5 }]);
  });

  describe('video bị loại', () => {
    const v = (id: string, publishedAt: number) => ({ id, title: id, publishedAt });

    it('lần quét đầu: ngày bị loại ước tính = ngày đăng (approx)', () => {
      const r = mergeParsed(undefined, { daily: [], punished: [v('a', now - 5 * DAY)], eligibleIds: [] }, now);
      expect(r.disqualified).toEqual([{ id: 'a', title: 'a', publishedAt: now - 5 * DAY, disqualifiedAt: now - 5 * DAY, approx: true }]);
      expect(r.postsScannedAt).toBe(now);
    });

    it('các lần sau: video mới bị loại lấy lúc phát hiện; video cũ giữ nguyên ngày', () => {
      const first = mergeParsed(undefined, { daily: [], punished: [v('a', now - 5 * DAY)], eligibleIds: ['b'] }, now - DAY);
      const r = mergeParsed(first, { daily: [], punished: [v('a', now - 5 * DAY), v('b', now - 3 * DAY)], eligibleIds: [] }, now);
      const byId = Object.fromEntries(r.disqualified.map((x) => [x.id, x]));
      expect(byId.a).toMatchObject({ disqualifiedAt: now - 5 * DAY, approx: true });
      expect(byId.b.disqualifiedAt).toBe(now);
      expect(byId.b.approx).toBeUndefined();
    });

    it('kháng nghị thành công (video hết bị loại) → gỡ khỏi danh sách', () => {
      const first = mergeParsed(undefined, { daily: [], punished: [v('a', now - DAY)], eligibleIds: [] }, now - DAY);
      const r = mergeParsed(first, { daily: [], punished: [], eligibleIds: ['a'] }, now);
      expect(r.disqualified).toEqual([]);
    });

    it('giữ ảnh bìa đã tải qua các lần làm mới', () => {
      const first = mergeParsed(undefined, { daily: [], punished: [v('a', now - DAY)], eligibleIds: [] }, now - DAY);
      const thumb = 'data:image/jpeg;base64,AAAA';
      const withThumb = { ...first, disqualified: first.disqualified.map((x) => ({ ...x, thumb })) };
      const r = mergeParsed(withThumb, { daily: [], punished: [v('a', now - DAY)], eligibleIds: [] }, now);
      expect(r.disqualified[0].thumb).toBe(thumb);
    });

    it('lần này không đọc được danh sách video → giữ danh sách cũ', () => {
      const first = mergeParsed(undefined, { daily: [], punished: [v('a', now - DAY)], eligibleIds: [] }, now - DAY);
      expect(mergeParsed(first, { daily: [] }, now).disqualified).toHaveLength(1);
    });
  });
});

describe('danh sách video theo tháng', () => {
  const now = at('2026-12-07T12:00');
  const pv = (id: string, publishedAt: number, extra: Partial<VideoStat> = {}) => ({
    id,
    title: id,
    publishedAt,
    status: 'eligible' as const,
    ...extra,
  });

  it('gộp qua nhiều lần làm mới: số mới ghi đè, giữ ảnh bìa, video lần này không đọc tới giữ số cũ', () => {
    const first = mergeParsed(undefined, { daily: [], videos: [pv('1', now - DAY, { views: 10 }), pv('2', now - 40 * DAY, { views: 5 })] }, now - DAY);
    const withThumb = { ...first, videos: first.videos.map((v) => (v.id === '1' ? { ...v, thumbFile: 'abcdef123456/1.jpg' } : v)) };
    const r = mergeParsed(withThumb, { daily: [], videos: [{ ...pv('1', now - DAY, { views: 99 }), thumbUrl: 'https://x' }] }, now);
    expect(r.videos.map((v) => v.id)).toEqual(['1', '2']);
    expect(r.videos[0]).toEqual({ ...pv('1', now - DAY, { views: 99 }), thumbFile: 'abcdef123456/1.jpg', updatedAt: now });
    expect(r.videos[1]).toMatchObject({ views: 5, updatedAt: now - DAY });
  });

  it('giữ mốc postsFullAt qua các lần gộp', () => {
    const r = mergeParsed({ ...empty, postsFullAt: now - DAY }, { daily: [], videos: [pv('1', now - DAY)] }, now);
    expect(r.postsFullAt).toBe(now - DAY);
  });

  it('bỏ video đăng quá 400 ngày', () => {
    const r = mergeParsed(undefined, { daily: [], videos: [pv('1', now - 401 * DAY), pv('2', now - 399 * DAY)] }, now);
    expect(r.videos.map((v) => v.id)).toEqual(['2']);
  });

  it('lọc theo tháng đăng (giờ máy), mới nhất trước, đúng ranh giới tháng', () => {
    const data = mergeParsed(
      undefined,
      {
        daily: [],
        videos: [
          pv('a', at('2026-11-30T23:59')),
          pv('b', at('2026-12-01T00:00')),
          pv('c', at('2026-12-06T10:00')),
          pv('d', at('2026-10-15T10:00')),
        ],
      },
      now,
    );
    expect(videosOfMonth(data, '2026-12').map((v) => v.id)).toEqual(['c', 'b']);
    expect(videosOfMonth(data, '2026-11').map((v) => v.id)).toEqual(['a']);
    expect(videosOfMonth(undefined, '2026-12')).toEqual([]);
  });

  describe('bài đăng mới (item_list) chưa có trong Creator Rewards', () => {
    const post = (id: string, publishedAt: number, extra: Partial<PostedVideo> = {}): PostedVideo => ({ id, title: id, publishedAt, ...extra });

    it('thêm với trạng thái unknown, chưa có thu nhập; video đã có trong Creator Rewards chỉ cập nhật số', () => {
      const r = mergeParsed(
        undefined,
        {
          daily: [],
          videos: [pv('old', now - 2 * DAY, { views: 10, rewards: 0.5 })],
          posts: [post('new', now - 3600, { views: 50, likes: 4, thumbUrl: 'https://x' }), post('old', now - 2 * DAY, { views: 30 })],
        },
        now,
      );
      expect(r.videos).toEqual([
        { id: 'new', title: 'new', publishedAt: now - 3600, status: 'unknown', pending: true, views: 50, likes: 4, updatedAt: now },
        { ...pv('old', now - 2 * DAY, { views: 30, rewards: 0.5 }), updatedAt: now },
      ]);
    });

    it('Creator Rewards có video rồi → thành eligible, có thu nhập, giữ ảnh bìa', () => {
      const first = mergeParsed(undefined, { daily: [], posts: [post('n', now - DAY, { views: 5 })] }, now - DAY);
      const withThumb = { ...first, videos: first.videos.map((v) => ({ ...v, thumbFile: 'abcdef123456/n.jpg' })) };
      const r = mergeParsed(withThumb, { daily: [], videos: [pv('n', now - DAY, { views: 8, rewards: 0.1 })], posts: [] }, now);
      expect(r.videos).toEqual([{ ...pv('n', now - DAY, { views: 8, rewards: 0.1 }), thumbFile: 'abcdef123456/n.jpg', updatedAt: now }]);
    });

    it('giữ bài đăng không có trong Creator Rewards (Creator Rewards đã có số tới sau ngày đăng mà vẫn thiếu)', () => {
      const first = mergeParsed(undefined, { daily: [], posts: [post('short', now - 3 * DAY), post('fresh', now - 3600)] }, now - 3600);
      expect(first.videos.map((v) => v.id)).toEqual(['fresh', 'short']);
      const r = mergeParsed(first, { daily: [], videos: [pv('cr', now - DAY)], posts: [post('short', now - 3 * DAY), post('fresh', now - 3600)] }, now);
      expect(r.videos.map((v) => [v.id, v.status])).toEqual([
        ['fresh', 'unknown'],
        ['cr', 'eligible'],
        ['short', 'unknown'],
      ]);
    });

    it(`giữ mọi bài đăng (kể cả cũ hơn ${PENDING_POST_DAYS} ngày); quá ${PENDING_POST_DAYS} ngày hiện "không có trong Creator Rewards"`, () => {
      const first = mergeParsed(undefined, { daily: [], posts: [post('p', now - DAY)] }, now - DAY);
      expect(first.videos).toHaveLength(1);
      const later = now - DAY + PENDING_POST_DAYS * DAY + 1000;
      expect(mergeParsed(first, { daily: [] }, later).videos.map((v) => v.id)).toEqual(['p']);
      // Kênh không có trong Creator Rewards: bài đăng 20 ngày trước vẫn vào danh sách
      const old = mergeParsed(undefined, { daily: [], posts: [post('q', now - 20 * DAY)] }, now);
      expect(old.videos.map((v) => [v.id, v.status])).toEqual([['q', 'unknown']]);
      expect(videoStatusKey(old.videos[0], now)).toBe('outside');
      expect(videoStatusKey(first.videos[0], now)).toBe('unknown'); // 1 ngày: còn chờ số liệu
      expect(videoStatusKey({ ...old.videos[0], status: 'eligible' }, now)).toBe('eligible');
      expect(videosToCheck(old, now)).toEqual([]); // quá 7 ngày: không đọc API thu nhập từng video
    });

    it('kiểm tra sớm: bị loại → Bị loại ngay + vào danh sách video bị loại; không bị phạt → Đủ điều kiện; video đã có trong Creator Rewards bỏ qua', () => {
      const first = mergeParsed(
        undefined,
        { daily: [], videos: [pv('cr', now - 2 * DAY)], posts: [post('p', now - 3600), post('q', now - 7200)] },
        now - 60_000,
      );
      const r = mergeParsed(
        first,
        {
          daily: [],
          checks: [
            { id: 'p', punished: true, title: 'P' },
            { id: 'q', punished: false },
            { id: 'cr', punished: true },
          ],
        },
        now,
      );
      expect(r.videos.map((v) => [v.id, v.status, v.pending ?? false])).toEqual([
        ['p', 'disqualified', true],
        ['q', 'eligible', true],
        ['cr', 'eligible', false],
      ]);
      // Đủ điều kiện nhưng chưa có thu nhập (chưa vào danh sách Creator Rewards)
      expect(r.videos.find((v) => v.id === 'q')?.rewards).toBeUndefined();
      expect(r.disqualified).toEqual([{ id: 'p', title: 'p', url: 'https://www.tiktok.com/video/p', publishedAt: now - 3600, disqualifiedAt: now }]);
      expect(videosToCheck(r, now).map((v) => v.id)).toEqual(['q']); // cr vừa đọc, p đã bị loại

      // Làm mới sau: bài đăng vẫn chờ → giữ Bị loại / Đủ điều kiện (vẫn kiểm tra lại video đủ điều kiện); danh sách
      // Creator Rewards có video → theo danh sách, giữ ngày bị loại
      const again = mergeParsed(r, { daily: [], posts: [post('p', now - 3600), post('q', now - 7200)] }, now + 60_000);
      expect(again.videos.find((v) => v.id === 'p')?.status).toBe('disqualified');
      expect(again.videos.find((v) => v.id === 'q')).toMatchObject({ status: 'eligible', pending: true });
      expect(videosToCheck(again, now + 60_000).map((v) => v.id)).toEqual(['q']);
      // Đủ điều kiện rồi TikTok gắn cờ sau → Bị loại
      const flagged = mergeParsed(again, { daily: [], checks: [{ id: 'q', punished: true }] }, now + 90_000);
      expect(flagged.videos.find((v) => v.id === 'q')?.status).toBe('disqualified');
      expect(flagged.disqualified.map((v) => v.id)).toContain('q');
      const listed = mergeParsed(
        again,
        { daily: [], videos: [pv('p', now - 3600, { status: 'disqualified' })], punished: [{ id: 'p', title: 'p' }], eligibleIds: [] },
        now + 2 * DAY,
      );
      expect(listed.videos.find((v) => v.id === 'p')).toMatchObject({ status: 'disqualified' });
      expect(listed.videos.find((v) => v.id === 'p')?.pending).toBeUndefined();
      expect(listed.disqualified.find((v) => v.id === 'p')?.disqualifiedAt).toBe(now);
    });

    it('bài đăng cũ (quá PENDING_POST_DAYS) mới phát hiện bị loại → ngày bị loại = ngày đăng (≈), không vào 30 ngày', () => {
      const nov = at('2026-10-20T10:00'); // quá 30 ngày trước now (7/12)
      const first = mergeParsed(undefined, { daily: [], posts: [post('old', nov), post('new', now - DAY)] }, now - 60_000);
      const r = mergeParsed(first, { daily: [], checks: [{ id: 'old', punished: true }, { id: 'new', punished: true }] }, now);
      expect(r.disqualified.find((v) => v.id === 'old')).toMatchObject({ disqualifiedAt: nov, approx: true });
      expect(r.disqualified.find((v) => v.id === 'new')).toMatchObject({ disqualifiedAt: now });
      expect(r.disqualified.find((v) => v.id === 'new')?.approx).toBeUndefined();
      expect(computeStats(r, '2026-12', now).disqualified30d.map((v) => v.id)).toEqual(['new']);
      // Bản đã lưu sai (ngày phát hiện) → sửa ở lần gộp sau; video có trong danh sách Creator Rewards không đụng
      const wrong = { ...r, disqualified: r.disqualified.map((v) => (v.id === 'old' ? { ...v, disqualifiedAt: now, approx: undefined } : v)) };
      expect(mergeParsed(wrong, { daily: [] }, now + 1000).disqualified.find((v) => v.id === 'old')).toMatchObject({ disqualifiedAt: nov, approx: true });
    });

    it('kiểm tra sớm: TikTok gỡ cờ bị loại → Đủ điều kiện, bỏ khỏi danh sách video bị loại', () => {
      const first = mergeParsed(undefined, { daily: [], posts: [post('p', now - 3600)] }, now - 60_000);
      const dq = mergeParsed(first, { daily: [], checks: [{ id: 'p', punished: true }] }, now);
      const r = mergeParsed(dq, { daily: [], checks: [{ id: 'p', punished: false }] }, now + 60_000);
      expect(r.videos[0]).toMatchObject({ status: 'eligible', pending: true });
      expect(r.disqualified).toEqual([]);
    });

    it('bản lưu cũ: unknown không có cờ pending vẫn coi là bài đang chờ', () => {
      const old = { ...empty, videos: [{ ...pv('p', now - 3600), status: 'unknown' as const, updatedAt: now - 1000 }] };
      expect(videosToCheck(old, now).map((v) => v.id)).toEqual(['p']);
      expect(mergeParsed(old, { daily: [] }, now + PENDING_POST_DAYS * DAY).videos.map((v) => v.id)).toEqual(['p']);
    });

    it('video đã xoá: không còn trong phạm vi tab Bài đăng đã đọc → bỏ; ngoài phạm vi / không đọc được → giữ', () => {
      const first = mergeParsed(
        undefined,
        { daily: [], videos: [pv('cr', now - 10 * DAY), pv('old', now - 40 * DAY)], posts: [post('a', now - DAY), post('b', now - 2 * DAY)] },
        now - 60_000,
      );
      expect(first.videos.map((v) => v.id)).toEqual(['a', 'b', 'cr', 'old']);
      // Đọc tab Bài đăng tới 20 ngày trước: 'b' và 'cr' không còn → đã xoá; 'old' (40 ngày) ngoài phạm vi → giữ
      const r = mergeParsed(
        first,
        { daily: [], videos: [pv('cr', now - 10 * DAY)], posts: [post('a', now - DAY)], postsScan: { from: now - 20 * DAY, ids: ['a', 'short'] } },
        now,
      );
      expect(r.videos.map((v) => v.id)).toEqual(['a', 'old']);
      // Không đọc được tab Bài đăng → không bỏ gì
      expect(mergeParsed(first, { daily: [] }, now).videos.map((v) => v.id)).toEqual(['a', 'b', 'cr', 'old']);
    });

    it('lần này không đọc được bài đăng → giữ bài đang chờ', () => {
      const first = mergeParsed(undefined, { daily: [], posts: [post('p', now - DAY)] }, now - DAY);
      expect(mergeParsed(first, { daily: [] }, now).videos.map((v) => v.id)).toEqual(['p']);
    });
  });

  it('RPM tự tính = thu nhập ÷ lượt xem × 1000; thiếu thu nhập hoặc chưa có view → null', () => {
    const base = { ...pv('1', now), updatedAt: now };
    expect(videoRpm({ ...base, rewards: 2, views: 4000 })).toBe(0.5);
    expect(videoRpm({ ...base, views: 4000 })).toBeNull();
    expect(videoRpm({ ...base, rewards: 2, views: 0 })).toBeNull();
  });
});

describe('số liệu chi tiết của video', () => {
  const now = at('2026-12-21T12:00');
  const video = (publishedAt: number, extra: Partial<VideoStat> = {}): VideoStat => ({
    id: '7711752435945016598',
    title: 'v',
    publishedAt,
    status: 'eligible',
    updatedAt: now,
    ...extra,
  });
  const insight = { rewards: [{ date: '2026-11-25', value: 0.05 }], likes: 11, plays: 1200 };

  it('chưa có → cần đọc', () => {
    expect(needsVideoInsight(video(at('2026-11-24T10:00')), now)).toBe(true);
  });

  it('video cũ: đọc lại sau 1 ngày; video mới (< 10 ngày): sau 1 giờ', () => {
    const old = video(at('2026-11-24T10:00'), { insight, insightAt: now });
    expect(needsVideoInsight(old, now + VIDEO_INSIGHT_MAX_AGE_MS.young)).toBe(false);
    expect(needsVideoInsight(old, now + VIDEO_INSIGHT_MAX_AGE_MS.old)).toBe(true);
    const young = video(at('2026-12-18T10:00'), { insight, insightAt: now });
    expect(needsVideoInsight(young, now + 60_000)).toBe(false);
    expect(needsVideoInsight(young, now + VIDEO_INSIGHT_MAX_AGE_MS.young)).toBe(true);
  });

  it('tim / bình luận lấy từ số liệu chi tiết; lượt xem lấy số đọc gần đây hơn', () => {
    const v = video(at('2026-11-24T10:00'), { views: 1118, likes: 0, comments: 0, updatedAt: now });
    expect(videoCounts(v)).toEqual({ views: 1118, likes: 0, comments: 0 });
    expect(videoCounts({ ...v, insight, insightAt: now + 1 })).toEqual({ views: 1200, likes: 11, comments: 0, rewards: 0.05 });
    expect(videoCounts({ ...v, insight, insightAt: now - 1 }).views).toBe(1118);
  });

  it('thu nhập: danh sách nhỏ hơn tổng 7 ngày đầu (danh sách trễ) → lấy tổng 7 ngày đầu (1,15 $ → 1,18 $), RPM theo số đó', () => {
    // Số thật @user4782563425832, video 7722130796496047382: danh sách đọc lúc TikTok mới có ngày 23/12
    const days = [
      { date: '2026-12-22', value: 0 },
      { date: '2026-12-23', value: 1.15 },
      { date: '2026-12-24', value: 0.03 },
      { date: '2026-12-25', value: null },
    ];
    const v = video(at('2026-12-23T06:00'), { rewards: 1.15, views: 1000, updatedAt: now });
    expect(videoCounts(v).rewards).toBe(1.15);
    expect(videoCounts({ ...v, insight: { rewards: days }, insightAt: now + 1 }).rewards).toBe(1.18);
    expect(videoRpm({ ...v, insight: { rewards: days }, insightAt: now + 1 })).toBe(1.18);
    // Làm mới danh sách sau đó mà TikTok vẫn trả 1,15 $ (danh sách trễ) → vẫn 1,18 $, không quay về 1,15 $
    expect(videoCounts({ ...v, insight: { rewards: days }, insightAt: now - 1 }).rewards).toBe(1.18);
    // Danh sách đã có thu nhập sau 7 ngày đầu → lớn hơn → theo danh sách
    expect(videoCounts({ ...v, rewards: 1.5, insight: { rewards: days }, insightAt: now + 1 }).rewards).toBe(1.5);
  });

  it('thu nhập: video cũ có thu nhập sau 7 ngày đầu → giữ tổng của danh sách dù biểu đồ đọc sau', () => {
    const v = video(at('2026-11-10T06:00'), { rewards: 21.02, updatedAt: now });
    const insight7 = { rewards: [{ date: '2026-11-10', value: 8 }, { date: '2026-11-11', value: 5 }] };
    expect(videoCounts({ ...v, insight: insight7, insightAt: now + 1 }).rewards).toBe(21.02);
  });

  it('thu nhập: chưa vào danh sách Creator Rewards → theo biểu đồ; biểu đồ chưa có số → không có', () => {
    const v = video(at('2026-12-24T06:00'), { pending: true, updatedAt: now });
    expect(videoCounts({ ...v, insight: { rewards: [{ date: '2026-12-24', value: 0.17 }] }, insightAt: now + 1 }).rewards).toBe(0.17);
    expect(videoCounts({ ...v, insight: { rewards: [{ date: '2026-12-24', value: null }] }, insightAt: now + 1 }).rewards).toBeUndefined();
    expect(videoCounts(v).rewards).toBeUndefined();
  });

  it('đọc API thu nhập: video 7 ngày, chưa bị loại; bài đang chờ mọi lần, video khác khi đã quá 1 giờ; mới nhất trước', () => {
    const mk = (id: string, publishedAt: number, extra: Partial<VideoStat> = {}) => ({ ...video(publishedAt, extra), id });
    const data: ChannelData = {
      ...empty,
      videos: [
        mk('1', now - 8 * DAY), // quá 7 ngày
        mk('2', now - 2 * DAY), // chưa đọc lần nào
        mk('3', now - DAY, { status: 'disqualified' }),
        mk('4', now - 3 * 3_600_000, { status: 'unknown', pending: true, checkedAt: now - 60_000 }), // đang chờ: mọi lần
        mk('5', now - DAY, { checkedAt: now - 10 * 60_000 }), // vừa đọc 10 phút trước
        mk('6', now - DAY - 1, { checkedAt: now - VIDEO_CHECK_MAX_AGE_MS }), // đã quá 1 giờ
        mk('7', now + 3_600_000), // hẹn giờ (tương lai)
        // Vừa đọc nhưng đã có thu nhập mà TikTok chưa có RPM → đọc lại mọi lần; có RPM rồi / chưa có thu nhập → chờ 1 giờ
        mk('8', now - 4 * 3_600_000, { rewards: 0.12, checkedAt: now - 60_000 }),
        mk('9', now - 5 * 3_600_000, { rewards: 0.12, tiktokRpm: 0.5, checkedAt: now - 60_000 }),
        mk('10', now - 6 * 3_600_000, { rewards: 0, checkedAt: now - 60_000 }),
        mk('11', now - 7 * 3_600_000, { checkRewards: 0.3, checkedAt: now - 60_000 }),
      ],
    };
    expect(videosToCheck(data, now).map((v) => v.id)).toEqual(['4', '8', '11', '6', '2']);
    const many: ChannelData = { ...empty, videos: Array.from({ length: 30 }, (_, k) => mk(String(100 + k), now - k * 3_600_000)) };
    expect(videosToCheck(many, now)).toHaveLength(MAX_VIDEO_CHECKS);
    expect(videosToCheck(many, now)[0].id).toBe('100');
    expect(videosToCheck(undefined, now)).toEqual([]);
  });

  it('API thu nhập: lưu tổng thu nhập + RPM TikTok cho cả video đã có trong danh sách; làm mới danh sách vẫn giữ', () => {
    // Số thật @user4782563425832 (26/12/2026): video 24/12 danh sách 1,12 $, API 1,12 $, RPM TikTok 0,89 $
    const id = '7722836211366251798';
    const pv = (publishedAt: number, extra: Partial<VideoStat>) => ({ id, title: 'v', publishedAt, status: 'eligible' as const, ...extra });
    const first = mergeParsed(undefined, { daily: [], videos: [pv(now - DAY, { rewards: 1.05, views: 2202 })] }, now - 60_000);
    const checked = mergeParsed(first, { daily: [], checks: [{ id, punished: false, rewards: 1.12, rpm: 0.89 }] }, now);
    expect(checked.videos[0]).toMatchObject({ status: 'eligible', checkRewards: 1.12, tiktokRpm: 0.89, checkedAt: now });
    expect(checked.videos[0].pending).toBeUndefined();
    expect(videoCounts(checked.videos[0]).rewards).toBe(1.12); // danh sách trễ 1,05 → lấy số lớn hơn
    const again = mergeParsed(checked, { daily: [], videos: [pv(now - DAY, { rewards: 1.05, views: 2300 })] }, now + 60_000);
    expect(again.videos[0]).toMatchObject({ checkRewards: 1.12, tiktokRpm: 0.89, checkedAt: now, views: 2300 });
    // Không có RPM lần này (TikTok trả 0) → giữ RPM lần trước
    const noRpm = mergeParsed(again, { daily: [], checks: [{ id, punished: false, rewards: 1.2 }] }, now + 120_000);
    expect(noRpm.videos[0]).toMatchObject({ checkRewards: 1.2, tiktokRpm: 0.89 });
  });

  it('RPM hiện: của TikTok nếu có; không có → tháng này "—", tháng trước ≈ tự tính', () => {
    const thisMonth = video(at('2026-12-05T10:00'), { rewards: 1, views: 2000 });
    const lastMonth = video(at('2026-11-10T10:00'), { rewards: 21.02, views: 18791 });
    expect(shownRpm({ ...thisMonth, tiktokRpm: 0.89 }, now)).toEqual({ value: 0.89, approx: false });
    expect(shownRpm(thisMonth, now)).toBeNull();
    expect(shownRpm(lastMonth, now)).toEqual({ value: 1.1186, approx: true });
    expect(shownRpm({ ...lastMonth, tiktokRpm: 1.5 }, now)).toEqual({ value: 1.5, approx: false });
    expect(shownRpm({ ...lastMonth, views: 0 }, now)).toBeNull();
  });

  it('setVideoInsight lưu vào đúng video; làm mới sau đó vẫn giữ', () => {
    const data: ChannelData = { ...empty, videos: [video(at('2026-11-24T10:00'), { thumbFile: 'aaaaaaaaaaaa/7711752435945016598.jpg' })] };
    const saved = setVideoInsight(data, '7711752435945016598', insight, now);
    expect(saved.videos[0]).toMatchObject({ insight, insightAt: now });
    expect(setVideoInsight(data, '1', insight, now)).toBe(data);
    const merged = mergeParsed(
      saved,
      { daily: [], videos: [{ id: '7711752435945016598', title: 'v', publishedAt: at('2026-11-24T10:00'), status: 'eligible', views: 9 }] },
      now + DAY,
    );
    expect(merged.videos[0]).toMatchObject({ views: 9, insight, insightAt: now, thumbFile: 'aaaaaaaaaaaa/7711752435945016598.jpg' });
  });
});
