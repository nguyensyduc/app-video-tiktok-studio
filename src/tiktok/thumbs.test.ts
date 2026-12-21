import { MAX_THUMBS_PER_REFRESH, MAX_VIDEO_THUMBS_PER_REFRESH, runPool, thumbFileOf, thumbsToFetch, videoThumbsToFetch } from './thumbs';

const CDN = 'https://p16-common-sign.tiktokcdn-eu.com/tos-no1a-p-0037-no/abc~tplv-tiktokx-origin.image?x-signature=x';
const stored = (id: string, thumb?: string) => ({ id, title: id, disqualifiedAt: 0, ...(thumb ? { thumb } : {}) });

describe('thumbsToFetch', () => {
  it('chỉ video bị loại chưa có ảnh, có link trên CDN TikTok', () => {
    const todo = thumbsToFetch(
      [stored('a'), stored('b', 'data:image/jpeg;base64,AA'), stored('c'), stored('d')],
      [
        { id: 'a', title: 'a', thumbUrl: CDN },
        { id: 'b', title: 'b', thumbUrl: CDN }, // đã có ảnh
        { id: 'c', title: 'c', thumbUrl: 'https://evil.example.com/x.jpg' }, // không phải CDN TikTok
        { id: 'd', title: 'd' }, // không có link
        { id: 'e', title: 'e', thumbUrl: CDN }, // không nằm trong danh sách đã lưu
      ],
    );
    expect(todo.map((v) => v.id)).toEqual(['a']);
  });

  it('giới hạn số ảnh mỗi lần làm mới', () => {
    const ids = Array.from({ length: MAX_THUMBS_PER_REFRESH + 5 }, (_, i) => `v${i}`);
    const todo = thumbsToFetch(ids.map((id) => stored(id)), ids.map((id) => ({ id, title: id, thumbUrl: CDN })));
    expect(todo).toHaveLength(MAX_THUMBS_PER_REFRESH);
  });

  it('lần này không đọc được danh sách video → không tải gì', () => {
    expect(thumbsToFetch([stored('a')], undefined)).toEqual([]);
  });
});

describe('videoThumbsToFetch', () => {
  const t = (iso: string) => new Date(iso).getTime();
  const sv = (id: string, publishedAt: number, thumbFile?: string) => ({
    id,
    title: id,
    publishedAt,
    status: 'eligible' as const,
    updatedAt: 0,
    ...(thumbFile ? { thumbFile } : {}),
  });
  const pv = (id: string, publishedAt: number, thumbUrl?: string) => ({ id, title: id, publishedAt, status: 'eligible' as const, thumbUrl });

  it('chỉ video chưa có ảnh, link trên CDN TikTok; tháng đang xem trước, rồi mới nhất trước', () => {
    const nov = t('2026-11-20T10:00');
    const dec1 = t('2026-12-01T10:00');
    const dec5 = t('2026-12-05T10:00');
    const todo = videoThumbsToFetch(
      [sv('1', nov), sv('2', dec1), sv('3', dec5), sv('4', dec5, thumbFileOf('abcdef123456', '4')), sv('5', dec5)],
      [pv('1', nov, CDN), pv('2', dec1, CDN), pv('3', dec5, CDN), pv('4', dec5, CDN), pv('5', dec5, 'https://evil.example.com/x.jpg'), pv('6', dec5, CDN)],
      '2026-11',
    );
    expect(todo.map((v) => v.id)).toEqual(['1', '3', '2']);
  });

  it('giới hạn số ảnh mỗi lần làm mới; không đọc được danh sách → không tải gì', () => {
    const ids = Array.from({ length: MAX_VIDEO_THUMBS_PER_REFRESH + 5 }, (_, i) => String(i + 1));
    const todo = videoThumbsToFetch(ids.map((id) => sv(id, 0)), ids.map((id) => pv(id, 0, CDN)), '2026-12');
    expect(todo).toHaveLength(MAX_VIDEO_THUMBS_PER_REFRESH);
    expect(videoThumbsToFetch([sv('1', 0)], undefined, '2026-12')).toEqual([]);
  });
});

describe('runPool', () => {
  it('chạy hết mọi việc, không quá `limit` việc cùng lúc', async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await runPool(Array.from({ length: 10 }, (_, i) => i), 4, async (i) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      done.push(i);
    });
    expect(done.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(peak).toBe(4);
  });

  it('một việc lỗi không làm dừng các việc khác; stop() → không bắt đầu thêm', async () => {
    const done: number[] = [];
    await runPool([1, 2, 3], 1, async (i) => {
      if (i === 1) throw new Error('lỗi');
      done.push(i);
    });
    expect(done).toEqual([2, 3]);
    const started: number[] = [];
    await runPool(
      [1, 2, 3, 4],
      1,
      async (i) => {
        started.push(i);
      },
      undefined,
      () => started.length >= 2,
    );
    expect(started).toEqual([1, 2]);
  });
});
