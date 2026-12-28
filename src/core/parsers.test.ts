import { csrfTokenOf, money, parseStudioResponses, parseVideoInsight, utcDateKey } from './parsers';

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

  describe('bài đăng mới nhất (/tiktok/creator/manage/item_list/v1/ – tab Bài đăng)', () => {
    const NOW = Date.UTC(2026, 11, 23, 12);
    const sec = Math.floor(NOW / 1000);
    const itemList = (items: unknown[], status = 0) => ({
      url: `${BASE}/tiktok/creator/manage/item_list/v1/?aid=1988&device_id=1`,
      body: { status_code: status, has_more: true, cursor: 20, item_list: items },
    });
    const item = (id: string, postSec: number, extra: Record<string, unknown> = {}) => ({
      item_id: id,
      desc: `Video ${id}`,
      post_time: String(postSec),
      cover_url: [`https://p16-sign.tiktokcdn-us.com/${id}.jpeg`],
      play_count: 120,
      like_count: '7',
      comment_count: 2,
      duration: 62379,
      visibility: 1,
      ...extra,
    });

    it('đọc mã, tiêu đề, ngày đăng (giây → ms), lượt xem / tim / bình luận, ảnh bìa', () => {
      const p = parseStudioResponses([itemList([item('7716000000000000001', sec - 3600)])], NOW);
      expect(p.posts).toEqual([
        {
          id: '7716000000000000001',
          title: 'Video 7716000000000000001',
          publishedAt: (sec - 3600) * 1000,
          views: 120,
          likes: 7,
          comments: 2,
          thumbUrl: 'https://p16-sign.tiktokcdn-us.com/7716000000000000001.jpeg',
        },
      ]);
      // không lẫn vào danh sách Creator Rewards
      expect(p.videos).toBeUndefined();
    });

    it('bỏ bài đang tải lên, hẹn giờ đăng, mã lạ, trùng; async_post rỗng vẫn giữ', () => {
      const p = parseStudioResponses(
        [
          itemList([
            item('1', sec - 60, { async_post: { project_id: 'x', status: 1 } }),
            item('2', sec + 3600),
            item('abc', sec - 60),
            item('3', sec - 60, { async_post: null }),
            item('4', sec - 60, { async_post: {} }),
          ]),
          itemList([item('3', sec - 60)]),
        ],
        NOW,
      );
      expect(p.posts?.map((v) => v.id)).toEqual(['3', '4']);
    });

    it('bỏ video dưới 1 phút (không thuộc Creator Rewards); không có duration thì giữ', () => {
      const p = parseStudioResponses(
        [itemList([item('1', sec - 60, { duration: 59_000 }), item('2', sec - 60, { duration: 60_000 }), item('3', sec - 60, { duration: undefined })])],
        NOW,
      );
      expect(p.posts?.map((v) => v.id)).toEqual(['2', '3']);
    });

    it('phạm vi đã đọc (postsScan): bài cũ nhất + mọi mã, kể cả bài dưới 1 phút; không tính bài chưa có lúc đăng', () => {
      const p = parseStudioResponses(
        [itemList([item('1', sec - 60), item('2', sec - 7200, { duration: 30_000 })]), itemList([item('3', sec - 86400), item('4', 0)])],
        NOW,
      );
      expect(p.postsScan).toEqual({ from: (sec - 86400) * 1000, ids: ['1', '2', '3'] });
      expect(parseStudioResponses([itemList([])], NOW).postsScan).toBeUndefined();
    });

    it('video ẩn (visibility khác 1) → bỏ khỏi posts và postsScan.ids, vẫn tính vào phạm vi đã đọc', () => {
      const p = parseStudioResponses(
        [itemList([item('1', sec - 60), item('2', sec - 7200, { visibility: 2, status: 140 }), item('3', sec - 86400, { visibility: undefined })])],
        NOW,
      );
      expect(p.posts?.map((v) => v.id)).toEqual(['1', '3']);
      expect(p.postsScan).toEqual({ from: (sec - 86400) * 1000, ids: ['1', '3'] });
    });

    it('response lỗi → posts undefined (giữ dữ liệu cũ); danh sách rỗng → []', () => {
      expect(parseStudioResponses([itemList([item('1', sec)], 8)], NOW).posts).toBeUndefined();
      expect(parseStudioResponses([itemList([])], NOW).posts).toEqual([]);
    });

    it('kiểm tra sớm (video_reward_analytics): mã video lấy từ URL, is_punished của chương trình Creator Rewards', () => {
      const vra = (id: string, punished: boolean, program = 9) => ({
        url: `${BASE}/tiktok/v1/creator/m10n_center/video_reward_analytics?aid=1988&video_id=${id}&start_date=1&end_date=2`,
        body: {
          status_code: 0,
          crp_analytics_data: { is_punished: punished, daily_rewards: [], total_rewards: usd(0) },
          video_analytics_video_info: {
            publish_date_unix_time: sec - 3600,
            video_name: 'Mới',
            video_thumbnail: 'https://p16-common-sign.tiktokcdn-eu.com/x.image',
            views: 0,
            video_analytics_programs: [{ is_punished: punished, m10n_program: program, program_name: 'Creator Rewards Programme' }],
          },
        },
      });
      const p = parseStudioResponses([vra('11', true), vra('12', false), vra('13', true, 7), { ...vra('14', true), body: { status_code: 0 } }], NOW);
      expect(p.checks).toEqual([
        { id: '11', punished: true, title: 'Mới', publishedAt: (sec - 3600) * 1000, thumbUrl: 'https://p16-common-sign.tiktokcdn-eu.com/x.image', rewards: 0 },
        { id: '12', punished: false, title: 'Mới', publishedAt: (sec - 3600) * 1000, thumbUrl: 'https://p16-common-sign.tiktokcdn-eu.com/x.image', rewards: 0 },
        // không thuộc Creator Rewards nhưng crp_analytics_data vẫn có cờ
        { id: '13', punished: true, title: 'Mới', publishedAt: (sec - 3600) * 1000, thumbUrl: 'https://p16-common-sign.tiktokcdn-eu.com/x.image', rewards: 0 },
      ]);
      // không lẫn với doanh thu kênh (/m10n_center/reward_analytics)
      expect(p.daily).toEqual([]);

      // Tổng thu nhập + RPM (rpm_integer / 100 như trang Studio) – số thật video 24/12 (26/12/2026); RPM 0 → không có
      const withRpm = vra('15', false);
      withRpm.body.crp_analytics_data = {
        ...withRpm.body.crp_analytics_data,
        total_rewards: usd(1.12),
        rpm_metadata: { average_watch_time_sec: 11, rpm_integer: 89, watched_full_video_ratio: 0 },
      } as typeof withRpm.body.crp_analytics_data;
      const zeroRpm = vra('16', false);
      zeroRpm.body.crp_analytics_data = {
        ...zeroRpm.body.crp_analytics_data,
        total_rewards: usd(21.02),
        rpm_metadata: { rpm_integer: 0 },
      } as typeof zeroRpm.body.crp_analytics_data;
      const q = parseStudioResponses([withRpm, zeroRpm], NOW);
      expect(q.checks?.map((c) => [c.id, c.rewards, c.rpm])).toEqual([
        ['15', 1.12, 0.89],
        ['16', 21.02, undefined],
      ]);
    });

    it('tt-csrf-token trong body API user', () => {
      expect(csrfTokenOf({ statusCode: 0, 'tt-csrf-token': 'aB3-_x.y=' })).toBe('aB3-_x.y=');
      expect(csrfTokenOf({ statusCode: 0 })).toBe('');
      expect(csrfTokenOf({ 'tt-csrf-token': 'bad token\r\n' })).toBe('');
      expect(csrfTokenOf(null)).toBe('');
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

describe('parseVideoInsight (insight màn chi tiết video)', () => {
  /** Theo ĐÚNG cấu trúc response thật (21/12/2026), số liệu rút gọn, các trường null khác bỏ bớt */
  const D0 = 1795478400; // 2026-11-24 0h UTC
  const entry = (sec: number, amount: number, status = 0) => ({
    name: String(sec),
    status,
    value: { amount, currency_code: 'USD', currency_symbol: '$', status },
  });
  const rt = (value: number) => ({ is_after_7d: false, is_data_delay: false, value: { status: 0, value } });
  const full = () => ({
    status_code: 0,
    status_msg: '',
    vv_history: null,
    video_like_history_7d: null,
    video_info: {
      aweme_id: '7711752435945016598',
      create_time: 1795561200, // 24/11 23:00 UTC
      desc: 'x',
      statistics: { play_count: 1118, digg_count: 11, comment_count: 0, share_count: 0, collect_count: 2 },
      video: { duration: 66731, height: 1920, width: 1080 },
    },
    video_rewards_data: {
      interval: 2,
      status: 0,
      list: [0, 0.05, 0, 0, 0, 0, 0].map((a, i) => entry(D0 + i * 86400, a)),
      total: { amount: 0.05, currency_code: 'USD', status: 0 },
    },
    video_vv_history_7d: [18, 1069, 12, 0, 3, 3, 1].map((value) => ({ status: 0, value })),
    video_per_duration_realtime: rt(15.31),
    video_total_duration_realtime: rt(19419),
    video_finish_rate_realtime: rt(0.1065),
    video_new_followers: { status: 0, value: 1 },
    video_traffic_source_percent_realtime: {
      is_after_7d: false,
      value: {
        status: 0,
        value: [
          { key: 'Search', str_value: '0.00', value: 0.004 },
          { key: 'For You', str_value: '0.98', value: 0.98 },
        ],
      },
    },
    item_search_terms: { status: 0, value: [{ key: 'ワンダーワイス', str_value: '0.45', value: 0.455 }] },
    video_retention_rate_realtime: {
      value: { status: 0, peak_value: 2000, list: [{ timestamp: '1000', value: 0.86 }, { timestamp: '0', value: 1 }] },
    },
  });

  it('đọc đủ các mục', () => {
    const r = parseVideoInsight(full());
    expect(r).toMatchObject({
      plays: 1118,
      likes: 11,
      comments: 0,
      shares: 0,
      saves: 2,
      durationSec: 66.7,
      avgWatchSec: 15.31,
      totalWatchSec: 19419,
      finishRate: 0.1065,
      newFollowers: 1,
      searchTerms: [{ key: 'ワンダーワイス', share: 0.455 }],
      retention: [
        { sec: 0, rate: 1 },
        { sec: 1, rate: 0.86 },
      ],
    });
    expect(r?.traffic?.map((t) => t.key)).toEqual(['For You', 'Search']); // nhiều trước
    expect(r?.rewards?.[1]).toEqual({ date: '2026-11-25', value: 0.05 });
    expect(r?.rewards).toHaveLength(7);
  });

  it('lượt xem theo ngày: cùng ngày với thu nhập, không có thu nhập thì đếm từ ngày đăng (UTC)', () => {
    expect(parseVideoInsight(full())?.views?.slice(0, 2)).toEqual([
      { date: '2026-11-24', value: 18 },
      { date: '2026-11-25', value: 1069 },
    ]);
    const noRewards = { ...full(), video_rewards_data: null };
    expect(parseVideoInsight(noRewards)?.views?.[0]).toEqual({ date: '2026-11-24', value: 18 });
  });

  it('ngày chưa có số → null; thu nhập status ≠ 0 → []', () => {
    const b = full();
    b.video_rewards_data.list[1] = entry(D0 + 86400, 0, 2);
    expect(parseVideoInsight(b)?.rewards?.[1]).toEqual({ date: '2026-11-25', value: null });
    expect(parseVideoInsight({ status_code: 0, video_rewards_data: { status: 2, total: { status: 2 } } })?.rewards).toEqual([]);
  });

  it('response lỗi → null; trường lạ bị bỏ qua', () => {
    expect(parseVideoInsight({ status_code: 8 })).toBeNull();
    expect(parseVideoInsight('x')).toBeNull();
    expect(parseVideoInsight({ status_code: 0, video_finish_rate_realtime: rt(7), item_search_terms: { status: 0, value: 'x' } })).toEqual({});
  });
});
