import { MAX_THUMBS_PER_REFRESH, thumbsToFetch } from './thumbs';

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
