import React from 'react';
import { Alert } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { DisqualifiedList } from './DisqualifiedList';

jest.mock('../native', () => ({ copyText: jest.fn(() => Promise.resolve(true)) }));
const mockCopy = jest.requireMock('../native').copyText as jest.Mock;

const VIDEO = { id: '42', title: 'Video', disqualifiedAt: 1, url: 'https://www.tiktok.com/@me/video/42' };

describe('DisqualifiedList', () => {
  let root: ReactTestRenderer.ReactTestRenderer;
  afterEach(async () => {
    await ReactTestRenderer.act(async () => root.unmount());
    jest.restoreAllMocks();
  });

  it('chỉ có nút chép link (không mở Safari / app TikTok, không bảng chia sẻ – đều tải trang bằng IP thật)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await ReactTestRenderer.act(async () => {
      root = ReactTestRenderer.create(<DisqualifiedList title="@me" videos={[VIDEO]} visible onClose={() => {}} />);
    });
    const labels = root.root.findAll((n) => typeof n.props.label === 'string').map((n) => n.props.label as string);
    expect(labels).toContain('Chép link video');
    expect(labels.some((l) => /Mở video|Chia sẻ/.test(l))).toBe(false);

    const btn = root.root.find((n) => n.props.label === 'Chép link video');
    await ReactTestRenderer.act(async () => btn.props.onPress());
    expect(mockCopy).toHaveBeenCalledWith(VIDEO.url);
    expect(alert).toHaveBeenCalledWith('Đã chép link video');
  });
});
