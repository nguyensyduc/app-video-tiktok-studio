import { COOLDOWN_MS, createReachEnd, END_THRESHOLD } from './reachEnd';

/** Khung nhìn cao 800, nội dung cao `content`, đang cuộn tới `y` */
const at = (y: number, content: number) => ({
  layoutMeasurement: { height: 800 },
  contentOffset: { y },
  contentSize: { height: content },
});
/** Vị trí cuộn vừa chạm ngưỡng "gần cuối" */
const nearEnd = (content: number) => content - 800 - END_THRESHOLD;

describe('createReachEnd – chống nạp dồn', () => {
  it('chưa tới gần cuối → không nạp', () => {
    const onEnd = jest.fn();
    createReachEnd(onEnd).onScroll(at(nearEnd(3000) - 1, 3000), 0);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('onScroll bắn liên tục ở gần cuối → chỉ nạp 1 lần cho mỗi chiều cao nội dung', () => {
    const onEnd = jest.fn();
    const r = createReachEnd(onEnd);
    for (let t = 0; t < 5000; t += 100) r.onScroll(at(nearEnd(3000) + 50, 3000), t);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('nội dung dài ra (đã hiện thêm) → nạp tiếp được, nhưng phải qua thời gian nghỉ', () => {
    const onEnd = jest.fn();
    const r = createReachEnd(onEnd);
    r.onScroll(at(nearEnd(3000), 3000), 0);
    r.onScroll(at(nearEnd(4200), 4200), COOLDOWN_MS - 1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    r.onScroll(at(nearEnd(4200), 4200), COOLDOWN_MS);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  it('hết video (nội dung không dài thêm) → không nạp nữa; reset khi đổi danh sách', () => {
    const onEnd = jest.fn();
    const r = createReachEnd(onEnd);
    r.onScroll(at(nearEnd(3000), 3000), 0);
    r.onScroll(at(nearEnd(3000), 3000), 10_000);
    expect(onEnd).toHaveBeenCalledTimes(1);
    r.reset();
    r.onScroll(at(nearEnd(2000), 2000), 10_000); // tháng khác, nội dung ngắn hơn
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});
