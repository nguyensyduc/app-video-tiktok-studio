import { money, parseStudioResponses, parseVideoRewards, utcDateKey } from './parsers';

/**
 * Fixture theo ĐÚNG cấu trúc các API của TikTok Studio web (ghi lại 07/12/2026), số liệu và tiêu đề là giả.
 */
const BASE = 'https://www.tiktok.com';
const usd = (units: number, nanos = 0) => ({
  currency: { code: 'USD', symbol: '$' },
  formatted: `$${(units + nanos / 1e9).toFixed(2)}`,
  units,
  nanos,
});
const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 1000;

const rewardAnalytics = {
  url: `${BASE}/tiktok/v1/creator/m10n_center/reward_analytics?aid=1988&locale=en`,
  body: {
    status_code: 0,
    status_msg: '',
    // tổng mọi chương trình, 60 ngày – không dùng khi có riêng Creator Rewards
    daily_estimated_income: [{ money: usd(9), time: day('2026-11-15') }],
    m10n_program_user_income: [
      {
        m10n_program: 7,
        m10n_program_name: 'LIVE rewards',
        daily_estimated_income: [{ money: usd(5), time: day('2026-11-15') }],
      },
      {
        m10n_program: 9,
        m10n_program_name: 'Creator Rewards Program',
        daily_estimated_income: [
          { money: usd(0), time: day('2026-11-13') + 15 * 3600 + 48 * 60 }, // mốc lẻ đầu chuỗi
          { money: usd(0, 20_000_000), time: day('2026-11-14') },
          { money: usd(0, 10_000_000), time: day('2026-11-15') },
          { money: usd(1, 50_000_000), time: day('2026-12-01') },
        ],
        thirty_d_income: { units: 1, nanos: 80_000_000 },
      },
    ],
  },
};

const perPost = (page: number, videos: unknown[], hasMore = true) => ({
  url: `${BASE}/tiktok/v1/creator/m10n_center/reward_analytics_per_post?aid=1988&page=${page}`,
  body: { status_code: 0, has_more: hasMore, current_page_number: page, video_analytics_video_list: videos },
});
const video = (id: string, title: string, publishedIso: string, punished: boolean, program = 9) => ({
  video_id: Number(id),
  video_id_str: id,
  video_name: title,
  publish_date_unix_time: day(publishedIso),
  views: 100,
  est_rewards: usd(0),
  video_analytics_programs: [
    { m10n_program: program, program_name: program === 9 ? 'Creator Rewards Program' : 'LIVE rewards', is_punished: punished },
  ],
});

const insight = (days: number, endDays: number, values: (number | null)[]) => ({
  url: `${BASE}/aweme/v2/data/insight/?aid=1988&type_requests=${encodeURIComponent(
    JSON.stringify([{ insigh_type: 'vv_history', days, end_days: endDays }]),
  )}`,
  body: {
    status_code: 0,
    vv_history: values.map((v) => (v == null ? { status: 2 } : { status: 0, value: v })),
  },
});

describe('helpers', () => {
  it('money: { units, nanos } → số tiền', () => {
    expect(money(usd(3, 100_000_000))).toBe(3.1);
    expect(money({ units: 0, nanos: 50_000_000 })).toBe(0.05);
    expect(money({ nanos: 10_000_000 })).toBe(0.01);
    expect(money({})).toBeUndefined();
  });
  it('ngày doanh thu theo UTC', () => {
    expect(utcDateKey(day('2026-11-15') * 1000)).toBe('2026-11-15');
  });
});

describe('parseStudioResponses', () => {
  it('doanh thu theo ngày lấy riêng chương trình Creator Rewards', () => {
    const r = parseStudioResponses([rewardAnalytics]);
    expect(r.daily).toEqual([
      { date: '2026-11-13', revenue: 0 },
      { date: '2026-11-14', revenue: 0.02 },
      { date: '2026-11-15', revenue: 0.01 },
      { date: '2026-12-01', revenue: 1.05 },
    ]);
    expect(r.currency).toBe('USD');
  });

  it('bỏ qua response lỗi (status_code ≠ 0)', () => {
    const r = parseStudioResponses([
      { url: rewardAnalytics.url, body: { status_code: 3016030, status_msg: 'Invalid parameters' } },
    ]);
    expect(r.daily).toEqual([]);
  });

  it('video bị loại: gộp nhiều trang, bỏ trùng, bỏ video không thuộc Creator Rewards', () => {
    const r = parseStudioResponses([
      perPost(0, [video('7714369265872145686', 'A', '2026-12-02', false), video('7714369265872145001', 'B', '2026-11-30', true)]),
      // trang 1 trùng trang 0 (TikTok đánh số từ 1)
      perPost(1, [video('7714369265872145686', 'A', '2026-12-02', false), video('7714369265872145001', 'B', '2026-11-30', true)]),
      perPost(2, [video('7714369265872145002', 'C', '2026-11-20', true), video('7714369265872145003', 'Live', '2026-11-19', true, 7)], false),
    ]);
    expect(r.punished).toEqual([
      { id: '7714369265872145001', title: 'B', publishedAt: day('2026-11-30') * 1000, url: 'https://www.tiktok.com/video/7714369265872145001' },
      { id: '7714369265872145002', title: 'C', publishedAt: day('2026-11-20') * 1000, url: 'https://www.tiktok.com/video/7714369265872145002' },
    ]);
    expect(r.eligibleIds).toEqual(['7714369265872145686']);
  });

  it('video bị loại: lấy link ảnh bìa (chỉ https)', () => {
    const thumb = 'https://p16-common-sign.tiktokcdn-eu.com/tos-no1a-p-0037-no/abc~tplv-tiktokx-origin.image?x-expires=1&x-signature=x';
    const r = parseStudioResponses([
      perPost(0, [
        { ...video('7714369265872145001', 'B', '2026-11-30', true), video_thumbnail: thumb },
        { ...video('7714369265872145002', 'C', '2026-11-29', true), video_thumbnail: 'http://insecure/x.jpg' },
      ]),
    ]);
    expect(r.punished?.map((v) => v.thumbUrl)).toEqual([thumb, undefined]);
  });

  it('danh sách video: giữ mọi video Creator Rewards kèm số liệu, trường không có thì bỏ trống', () => {
    const thumb = 'https://p16-common-sign.tiktokcdn-eu.com/tos-no1a-p-0037-no/abc~tplv-tiktokx-origin.image?x-signature=x';
    const r = parseStudioResponses([
      perPost(0, [
        { ...video('7714369265872145686', 'A', '2026-12-02', false), views: 2000, est_rewards: usd(1, 500_000_000), video_thumbnail: thumb },
        video('7714369265872145001', 'B', '2026-11-30', true),
        video('7714369265872145003', 'Live', '2026-11-19', false, 7),
      ]),
    ]);
    expect(r.videos).toEqual([
      {
        id: '7714369265872145686',
        title: 'A',
        publishedAt: day('2026-12-02') * 1000,
        status: 'eligible',
        views: 2000,
        rewards: 1.5,
        thumbUrl: thumb,
      },
      { id: '7714369265872145001', title: 'B', publishedAt: day('2026-11-30') * 1000, status: 'disqualified', views: 100, rewards: 0 },
    ]);
  });

  it('danh sách video: đọc tim / bình luận (tên trường như response thật)', () => {
    const r = parseStudioResponses([
      perPost(0, [{ ...video('7714369265872145001', 'B', '2026-11-30', true), likes: 120, comments: '7', shares: 3, saves: 1 }]),
    ]);
    expect(r.videos?.[0]).toMatchObject({ likes: 120, comments: 7, status: 'disqualified' });
  });

  it('không có danh sách video → punished undefined (giữ dữ liệu cũ)', () => {
    expect(parseStudioResponses([rewardAnalytics]).punished).toBeUndefined();
  });

  it('lượt xem: phần tử cuối là ngày (hôm nay − end_days), bỏ ngày chưa có số', () => {
    const now = new Date(2026, 11, 7, 12).getTime();
    const r = parseStudioResponses([insight(4, 1, [10, 20, 30, null])], now);
    // 4 ngày kết thúc hôm qua (06/12): 03, 04, 05 có số; 06 chưa có
    expect(r.views).toEqual([
      { date: '2026-12-03', views: 10 },
      { date: '2026-12-04', views: 20 },
      { date: '2026-12-05', views: 30 },
    ]);
  });

  it('lượt xem: lấy chuỗi dài nhất khi trang gọi nhiều lần', () => {
    const now = new Date(2026, 11, 7, 12).getTime();
    const r = parseStudioResponses([insight(2, 1, [5, null]), insight(4, 1, [1, 2, 3, null])], now);
    expect(r.views?.length).toBe(3);
  });

  describe('trạng thái Creator Rewards (/m10n_center/all_programs)', () => {
    const now = Date.UTC(2026, 11, 7);
    const cr = (extra: object = {}) => ({
      m10n_project: 9,
      name: 'Creator Rewards Program',
      access_restriction_info: { is_access_restricted: false },
      requirements_met: 0,
      total_requirements: 0,
      web_page_info: { button_text: 'View', status: false },
      ...extra,
    });
    const other = { m10n_project: 13, name: 'Subscription' };
    const all = (body: object) => ({ url: `${BASE}/tiktok/v1/creator/m10n_center/all_programs?aid=1988`, body: { status_code: 0, ...body } });

    it('đang hoạt động (cấu trúc thật của tài khoản đang tham gia)', () => {
      const r = parseStudioResponses([all({ active_m10n_programs: [cr()], eligible_to_apply_m10n_programs: [other] })], now);
      expect(r.program).toEqual({ status: 'active', buttonText: 'View' });
    });

    it('đang tham gia nhưng bị hạn chế', () => {
      const r = parseStudioResponses([all({ active_m10n_programs: [cr({ access_restriction_info: { is_access_restricted: true } })] })], now);
      expect(r.program?.status).toBe('restricted');
    });

    it('không đủ điều kiện, kèm số điều kiện đã đạt', () => {
      const r = parseStudioResponses([
        all({ active_m10n_programs: [], ineligible_to_apply_m10n_programs: [cr({ requirements_met: 2, total_requirements: 4, web_page_info: { button_text: 'Ineligible' } })] }),
      ], now);
      expect(r.program).toEqual({ status: 'ineligible', requirementsMet: 2, totalRequirements: 4, buttonText: 'Ineligible' });
    });

    it('mốc thời gian tương lai trong đối tượng chương trình → ngày tham gia lại', () => {
      const rejoin = now / 1000 + 20 * 86400;
      const r = parseStudioResponses([
        all({ ineligible_to_apply_m10n_programs: [cr({ reapply_info: { available_time: rejoin }, created_time: now / 1000 - 86400 })] }),
      ], now);
      expect(r.program).toMatchObject({ status: 'ineligible', rejoinAt: rejoin * 1000 });
    });

    it('có danh sách nhưng không có Creator Rewards → unknown; không có API → undefined', () => {
      expect(parseStudioResponses([all({ active_m10n_programs: [other] })], now).program).toEqual({ status: 'unknown' });
      expect(parseStudioResponses([rewardAnalytics], now).program).toBeUndefined();
    });
  });

  it('username / nickname từ /tiktokstudio/api/web/user', () => {
    const r = parseStudioResponses([
      {
        url: `${BASE}/tiktokstudio/api/web/user?aid=1988`,
        body: { statusCode: 0, userBaseInfo: { UserProfile: { UserBase: { UniqId: 'kenh_a', NickName: 'Kênh A' } } } },
      },
    ]);
    expect(r).toMatchObject({ username: 'kenh_a', nickname: 'Kênh A' });
  });
});

describe('parseVideoRewards (insight video_rewards_data)', () => {
  /** Cấu trúc response thật của trang phân tích video (21/12/2026), các trường null khác bỏ bớt */
  const entry = (sec: number, amount: number, status = 0) => ({
    name: String(sec),
    status,
    value: { amount, currency_code: 'USD', currency_symbol: '$', status },
  });
  const body = (rewards: unknown, status_code = 0) => ({
    status_code,
    status_msg: '',
    vv_history: null,
    video_vv_history_7d: null,
    video_rewards_data: rewards,
  });
  const D0 = 1795478400; // 2026-11-24 0h UTC

  it('7 ngày đầu theo ngày UTC, cũ → mới, kèm tổng', () => {
    const list = [0, 0.05, 0, 0, 0, 0, 0].map((a, i) => entry(D0 + i * 86400, a));
    const r = parseVideoRewards(
      body({ interval: 2, status: 0, list: list.reverse(), total: { amount: 0.05, currency_code: 'USD', status: 0 } }),
    );
    expect(r?.total).toBe(0.05);
    expect(r?.days).toHaveLength(7);
    expect(r?.days[0]).toEqual({ date: '2026-11-24', amount: 0 });
    expect(r?.days[1]).toEqual({ date: '2026-11-25', amount: 0.05 });
    expect(r?.days[6].date).toBe('2026-11-30');
  });

  it('ngày TikTok chưa có số → amount null', () => {
    const r = parseVideoRewards(body({ status: 0, list: [entry(D0, 0.1), entry(D0 + 86400, 0, 2)] }));
    expect(r).toEqual({ days: [{ date: '2026-11-24', amount: 0.1 }, { date: '2026-11-25', amount: null }] });
  });

  it('status ≠ 0 (không có số cho video) → days rỗng', () => {
    expect(parseVideoRewards(body({ status: 2, total: { status: 2 } }))).toEqual({ days: [] });
  });

  it('response lỗi / thiếu video_rewards_data → null (không lưu)', () => {
    expect(parseVideoRewards(body({ status: 0, list: [] }, 8))).toBeNull();
    expect(parseVideoRewards(body(null))).toBeNull();
    expect(parseVideoRewards('x')).toBeNull();
  });
});
