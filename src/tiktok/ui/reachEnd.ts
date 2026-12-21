/** Cách đáy nội dung bấy nhiêu px thì coi là đã cuộn tới cuối (nạp trước khi người dùng chạm hẳn đáy) */
export const END_THRESHOLD = 400;
/** Hai lần nạp thêm cách nhau ít nhất bấy nhiêu ms */
export const COOLDOWN_MS = 600;

export type ScrollMetrics = {
  layoutMeasurement: { height: number };
  contentOffset: { y: number };
  contentSize: { height: number };
};

/**
 * Phát hiện cuộn tới cuối để nạp thêm, chống gọi dồn (onScroll bắn liên tục khi đang ở gần đáy):
 *  - mỗi chiều cao nội dung chỉ nạp MỘT lần: phải đợi danh sách dài ra (đã hiện thêm video) mới nạp tiếp;
 *    hết video thì nội dung không dài thêm → không nạp nữa
 *  - và cách lần trước ít nhất COOLDOWN_MS
 * reset() khi danh sách đổi (đổi tháng / kênh) – nội dung có thể ngắn lại.
 */
export function createReachEnd(onEnd: () => void) {
  let lockedHeight = 0;
  let lastAt = -Infinity;
  return {
    onScroll({ layoutMeasurement, contentOffset, contentSize }: ScrollMetrics, now = Date.now()) {
      if (layoutMeasurement.height + contentOffset.y < contentSize.height - END_THRESHOLD) return;
      if (contentSize.height <= lockedHeight || now - lastAt < COOLDOWN_MS) return;
      lockedHeight = contentSize.height;
      lastAt = now;
      onEnd();
    },
    reset() {
      lockedHeight = 0;
      lastAt = -Infinity;
    },
  };
}
