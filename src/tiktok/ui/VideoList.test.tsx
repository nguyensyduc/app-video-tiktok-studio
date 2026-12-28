import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { TiktokStateSchema } from '../../core';
import { useTiktok } from '../store';
import { PAGE_SIZE, VideoList } from './VideoList';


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

/** Đọc ngầm trạng thái – thay bằng hàm giả (không gọi mạng trong test) */
const checkVideoStatuses = jest.fn();

/** `n` video đăng trong tháng 12/2026 (giờ máy), mới nhất trước */
const setup = (n: number, status: 'unknown' | 'eligible' = 'unknown') =>
  useTiktok.setState({
    checkVideoStatuses,
    checkingVideos: {},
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
            status,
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
    root = track(ReactTestRenderer.create(el()));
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
  return { rows, text, reachEnd, root: () => root };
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

describe('VideoList – bấm vào video', () => {
  it('gọi onOpen với mã video', async () => {
    setup(3);
    const onOpen = jest.fn();
    let root!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      root = track(ReactTestRenderer.create(<VideoList accountId={ACC} monthLabel="Tháng 12/2026" onOpen={onOpen} />));
    });
    // Một dòng có thể khớp nhiều node (Pressable + node nó bọc) → mỗi onPress một lần
    const presses = [
      ...new Set(
        root.root
          .findAll((n) => typeof n.props.onPress === 'function' && /^Mở chi tiết video/.test(n.props.accessibilityHint ?? ''))
          .map((n) => n.props.onPress as () => void),
      ),
    ];
    expect(presses).toHaveLength(3);
    await ReactTestRenderer.act(async () => presses[1]());
    expect(onOpen).toHaveBeenCalledWith('1001');
  });
});

describe('VideoList – đọc ngầm trạng thái video "Chờ số liệu"', () => {
  beforeEach(() => checkVideoStatuses.mockClear());

  it('gửi các video đang hiện còn chờ số liệu; hiện thêm thì gửi thêm', async () => {
    setup(15);
    const f = await render();
    expect(checkVideoStatuses).toHaveBeenLastCalledWith(ACC, Array.from({ length: PAGE_SIZE }, (_, i) => String(1000 + i)));
    await f.reachEnd();
    expect(checkVideoStatuses).toHaveBeenLastCalledWith(ACC, Array.from({ length: 15 }, (_, i) => String(1000 + i)));
  });

  it('không có video chờ số liệu → không gửi', async () => {
    setup(3, 'eligible');
    await render();
    expect(checkVideoStatuses).not.toHaveBeenCalled();
  });
});

describe('VideoList – loading khi đang đọc API thu nhập của video', () => {
  it('chỉ dòng video đang kiểm tra có loading', async () => {
    setup(3);
    const f = await render();
    const spinners = () => f.root().root.findAll((n) => n.props.accessibilityLabel === 'Đang kiểm tra trạng thái video' && typeof n.type !== 'string');
    expect(spinners()).toHaveLength(0);
    await ReactTestRenderer.act(async () => useTiktok.setState({ checkingVideos: { '1001': true } }));
    expect(spinners()).toHaveLength(1);
    await ReactTestRenderer.act(async () => useTiktok.setState({ checkingVideos: {} }));
    expect(spinners()).toHaveLength(0);
  });
});
