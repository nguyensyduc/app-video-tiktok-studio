import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { TiktokStateSchema } from '../../core';
import { useTiktok } from '../store';
import { PAGE_SIZE, VideoList } from './VideoList';

const ACC = 'aaaaaaaaaaaa';

/** `n` video đăng trong tháng 12/2026 (giờ máy), mới nhất trước */
const setup = (n: number) =>
  useTiktok.setState({
    month: '2026-12',
    state: TiktokStateSchema.parse({
      accounts: [{ id: ACC, status: 'ok' }],
      data: {
        [ACC]: {
          videos: Array.from({ length: n }, (_, i) => ({
            id: String(1000 + i),
            title: `Video ${i}`,
            publishedAt: new Date(2026, 11, 28, 12).getTime() - i * 3_600_000,
            views: 100,
            updatedAt: 1,
          })),
        },
      },
    }),
  });

const render = async () => {
  let root!: ReactTestRenderer.ReactTestRenderer;
  let tick = 0;
  const el = () => <VideoList accountId={ACC} monthLabel="Tháng 12/2026" loadMoreTick={tick} />;
  await ReactTestRenderer.act(async () => {
    root = ReactTestRenderer.create(el());
  });
  /** Số dòng video đang hiện (chỉ đếm Text gốc, không đếm component bọc) */
  const rows = () =>
    root.root.findAll(
      (n) => typeof n.type === 'string' && n.props.numberOfLines === 2 && /^Video \d+$/.test(String(n.props.children)),
    ).length;
  const text = () =>
    root.root
      .findAll((n) => typeof n.type === 'string')
      .map((n) => [n.props.children].flat().join(''))
      .join('\n');
  /** Màn chứa báo cuộn tới cuối */
  const reachEnd = async () => {
    tick++;
    await ReactTestRenderer.act(async () => root.update(el()));
  };
  return { rows, text, reachEnd };
};

describe('VideoList – cuộn tới cuối hiện thêm', () => {
  it('mỗi lần tới cuối hiện thêm 10 video, hết thì báo đã hiện hết', async () => {
    setup(23);
    const f = await render();
    expect(f.rows()).toBe(PAGE_SIZE);
    expect(f.text()).toContain('còn 13 video');
    await f.reachEnd();
    expect(f.rows()).toBe(20);
    await f.reachEnd();
    expect(f.rows()).toBe(23);
    expect(f.text()).toContain('Đã hiện hết 23 video');
    await f.reachEnd(); // tới cuối khi đã hết → không đổi
    expect(f.rows()).toBe(23);
  });

  it('không quá 10 video → không có dòng xem thêm / hết', async () => {
    setup(PAGE_SIZE);
    const f = await render();
    expect(f.rows()).toBe(PAGE_SIZE);
    expect(f.text()).not.toMatch(/xem thêm|hiện hết/);
  });

  it('đổi tháng → quay lại 10 video đầu', async () => {
    setup(23);
    const f = await render();
    await f.reachEnd();
    expect(f.rows()).toBe(20);
    await ReactTestRenderer.act(async () => useTiktok.getState().setMonth('2026-11'));
    await ReactTestRenderer.act(async () => useTiktok.getState().setMonth('2026-12'));
    expect(f.rows()).toBe(PAGE_SIZE);
  });
});
