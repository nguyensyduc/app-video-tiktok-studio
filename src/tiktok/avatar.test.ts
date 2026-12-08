import { parseStudioResponses } from '../core';
import { avatarKeyOf, pickAvatar } from './avatar';

const MINE = 'tos-maliva-avt-0068/7a1b2c3d4e5f';
const OTHER = 'tos-useast5-avt-0068-tx/99887766';
const cdn = (uri: string, size = 100, host = 'p16-sign-va.tiktokcdn.com') =>
  `https://${host}/${uri}~tplv-tiktokx-cropcenter:${size}:${size}.webp?x-expires=1&x-signature=abc`;
const userResp = (base: object) => ({
  url: 'https://www.tiktok.com/tiktokstudio/api/web/user?aid=1988',
  body: { status_code: 0, userBaseInfo: { UserProfile: { UserBase: { UniqId: 'me.channel', NickName: 'Me', ...base } } } },
});

describe('đọc mã avatar từ API user', () => {
  it('lấy mã ảnh trong trường Avatar*', () => {
    const p = parseStudioResponses([userResp({ AvatarThumb: { Uri: MINE, UrlList: [] } })]);
    expect(p.username).toBe('me.channel');
    expect(p.avatarUri).toBe(MINE);
    expect(p.avatarUrl).toBeUndefined();
  });

  it('lấy cả link đầy đủ nếu API có trả', () => {
    const p = parseStudioResponses([userResp({ Avatar: { UrlList: [cdn(MINE)] } })]);
    expect(p.avatarUrl).toBe(cdn(MINE));
    expect(p.avatarUri).toBe(MINE);
  });

  it('không nhặt mã ảnh ở trường không phải avatar', () => {
    const p = parseStudioResponses([userResp({ CoverUri: OTHER })]);
    expect(p.avatarUri).toBeUndefined();
  });
});

describe('pickAvatar', () => {
  const page = [cdn(OTHER), cdn(MINE, 720, 'p77-sign.tiktokcdn-us.com'), cdn(MINE)];

  it('chọn đúng ảnh của kênh dù ảnh người khác đứng trước', () => {
    expect(pickAvatar({ avatarUri: MINE }, page)).toBe(page[1]);
  });

  it('ưu tiên link từ API', () => {
    const api = cdn(MINE, 168);
    expect(pickAvatar({ avatarUri: MINE, avatarUrl: api }, page)).toBe(api);
  });

  it('biết mã ảnh mà không có link khớp → không chọn ảnh nào', () => {
    expect(pickAvatar({ avatarUri: MINE }, [cdn(OTHER)])).toBeUndefined();
  });

  it('không biết mã ảnh → ảnh đầu tiên (như desktop)', () => {
    expect(pickAvatar({}, page)).toBe(page[0]);
  });

  it('cùng mã ảnh nhưng khác thư mục CDN (dữ liệu thật từ Studio)', () => {
    const real =
      'https://p16-common-sign.tiktokcdn-eu.com/tos-no1a-avt-0068c001-no/a160ecbaea22f7541ad72259cf85f3ac~tplv-tiktokx-cropcenter:720:720.jpeg?x-expires=1&x-signature=x';
    expect(pickAvatar({ avatarUri: 'tos-maliva-avt-0068/a160ecbaea22f7541ad72259cf85f3ac' }, [cdn(OTHER), real])).toBe(real);
  });

  it('đọc được mã ảnh dạng thư mục 0068c001-no', () => {
    const p = parseStudioResponses([userResp({ AvatarUris: ['x', 'tos-no1a-avt-0068c001-no/a160ec'] })]);
    expect(p.avatarUri).toBe('tos-no1a-avt-0068c001-no/a160ec');
  });

  it('bỏ link không phải CDN TikTok', () => {
    expect(pickAvatar({}, [`https://evil.example.com/${MINE}~x.jpeg`])).toBeUndefined();
  });

  it('mã ảnh = đường dẫn trước "~"', () => {
    expect(avatarKeyOf(cdn(MINE))).toBe(`/${MINE}`);
  });
});
