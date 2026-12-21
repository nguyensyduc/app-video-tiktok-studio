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

const setup = (extra: Partial<VideoStat> = {}, videoRewardsError: Record<string, string> = {}) => {
  const load = jest.fn();
  useTiktok.setState({
    loadVideoRewards: load,
    videoFetch: null,
    videoRewardsError,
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
  it('chưa có số theo ngày → mở màn là đọc từ TikTok', async () => {
    const load = setup();
    const text = await render();
    expect(load).toHaveBeenCalledWith(ACC, VID);
    expect(text).toContain('Video thử');
    expect(text).toContain('Thu nhập 7 ngày đầu');
  });

  it('số đã chốt → hiện biểu đồ, không gọi mạng', async () => {
    const load = setup({
      dailyRewards: [
        { date: '2026-11-24', amount: 0 },
        { date: '2026-11-25', amount: 0.05 },
      ],
      dailyRewardsAt: PUBLISHED + 11 * 86_400_000,
    });
    const text = await render();
    expect(load).not.toHaveBeenCalled();
    expect(text).toContain('25/11');
    expect(text).toMatch(/Cập nhật/);
  });

  it('lỗi → hiện lỗi và nút Thử lại', async () => {
    setup({}, { [VID]: 'Hết thời gian chờ' });
    const text = await render();
    expect(text).toContain('Hết thời gian chờ');
    expect(text).toContain('Thử lại');
  });
});
