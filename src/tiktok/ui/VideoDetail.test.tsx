import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { TiktokStateSchema, type VideoStat } from '../../core';
import { useTiktok } from '../store';
import { VideoDetail } from './VideoDetail';


/** Gỡ mọi cây đã render sau mỗi test – tránh cây cũ nhận cập nhật store của test sau (cảnh báo act) */
const mounted: ReactTestRenderer.ReactTestRenderer[] = [];
const track = (r: ReactTestRenderer.ReactTestRenderer) => {
  mounted.push(r);
  return r;
};
afterEach(async () => {
  await ReactTestRenderer.act(async () => mounted.splice(0).forEach((r) => r.unmount()));
});

const ACC = 'aaaaaaaaaaaa';
const VID = '7711752435945016598';
const PUBLISHED = new Date(2026, 10, 24, 10).getTime();

const setup = (extra: Partial<VideoStat> = {}, videoInsightError: Record<string, string> = {}) => {
  const load = jest.fn();
  useTiktok.setState({
    loadVideoInsight: load,
    videoFetch: null,
    videoInsightError,
    state: TiktokStateSchema.parse({
      accounts: [{ id: ACC, status: 'ok' }],
      data: {
        [ACC]: {
          currency: 'USD',
          videos: [{ id: VID, title: 'Video thử', publishedAt: PUBLISHED, views: 1118, rewards: 0.05, status: 'eligible', updatedAt: 1, ...extra }],
        },
      },
    }),
  });
  return load;
};

const render = async () => {
  let root!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    root = track(ReactTestRenderer.create(<VideoDetail accountId={ACC} videoId={VID} onBack={() => {}} />));
  });
  return root.root
    .findAll((n) => typeof n.type === 'string')
    .map((n) => [n.props.children].flat().join(''))
    .join('\n');
};

describe('VideoDetail', () => {
  it('chưa có số liệu chi tiết → mở màn là đọc từ TikTok', async () => {
    const load = setup();
    const text = await render();
    expect(load).toHaveBeenCalledWith(ACC, VID);
    expect(text).toContain('Video thử');
    expect(text).toContain('Chưa có số liệu chi tiết');
  });

  it('số liệu còn mới → hiện đủ các mục, không gọi mạng', async () => {
    const load = setup({
      insight: {
        rewards: [
          { date: '2026-11-24', value: 0 },
          { date: '2026-11-25', value: 0.05 },
        ],
        views: [
          { date: '2026-11-24', value: 18 },
          { date: '2026-11-25', value: 1069 },
        ],
        likes: 11,
        saves: 2,
        finishRate: 0.1065,
        avgWatchSec: 15.31,
        traffic: [{ key: 'For You', share: 0.98 }],
        searchTerms: [{ key: 'bleach', share: 0.45 }],
        retention: [
          { sec: 0, rate: 1 },
          { sec: 3, rate: 0.5 },
        ],
      },
      insightAt: Date.now(),
    });
    const text = await render();
    expect(load).not.toHaveBeenCalled();
    for (const t of ['Thu nhập 7 ngày đầu', 'Người xem', '10,7%', '15,3 giây', 'Dành cho bạn', '98%', 'bleach', 'Giữ chân người xem', 'Tải lại']) {
      expect(text).toContain(t);
    }
    expect(text).toMatch(/Lượt tim\n11/);
    expect(text).toMatch(/Lượt xem\n1\.118/); // dưới 10.000 → đủ số, không "1,1 N"
    expect(text).not.toContain('Lượt xem 7 ngày đầu'); // đã bỏ: TikTok trễ số theo ngày, biểu đồ thiếu
  });

  it('lỗi → hiện lỗi và nút Thử lại', async () => {
    setup({}, { [VID]: 'Hết thời gian chờ' });
    const text = await render();
    expect(text).toContain('Hết thời gian chờ');
    expect(text).toContain('Thử lại');
  });
});
