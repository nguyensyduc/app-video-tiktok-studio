import React from 'react';
import { Alert, TextInput } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { TiktokStateSchema, type TiktokProxy } from '../../core';
import { useTiktok } from '../store';
import { ProxyForm } from './ProxyForm';
import { Btn } from './theme';

const PROXY: TiktokProxy = {
  id: 'aaaaaaaaaaaa',
  type: 'socks5',
  host: '1.2.3.4',
  port: 1080,
  username: 'u',
  hasPassword: true,
  check: { ok: true, ip: '1.2.3.4', at: 1 },
};

/** Đặt state: proxy PROXY, gắn cho `accounts` tài khoản */
const setup = (accounts: number) =>
  useTiktok.setState({
    state: TiktokStateSchema.parse({
      proxies: [PROXY],
      accounts: Array.from({ length: accounts }, (_, i) => ({ id: `b${i}`.padEnd(12, '0'), status: 'ok', proxyId: PROXY.id })),
    }),
  });

const render = async () => {
  let root!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    root = ReactTestRenderer.create(<ProxyForm visible proxy={PROXY} onClose={jest.fn()} onSaved={jest.fn()} />);
  });
  const input = (placeholder: string) => root.root.findAll((n) => n.type === TextInput && n.props.placeholder === placeholder)[0];
  const press = async (label: string) => {
    const btn = root.root.findAll((n) => n.type === Btn && n.props.label === label)[0];
    await ReactTestRenderer.act(async () => btn.props.onPress());
  };
  const type = async (placeholder: string, text: string) => {
    await ReactTestRenderer.act(async () => input(placeholder).props.onChangeText(text));
  };
  return { root, press, type };
};

const titles = (spy: jest.SpyInstance) => spy.mock.calls.map((c) => c[0]);

describe('ProxyForm – cảnh báo đổi IP của tài khoản đang dùng proxy', () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => alert.mockRestore());

  it('đổi máy chủ của proxy đang có tài khoản → hỏi trước, "Vẫn đổi" mới đi tiếp', async () => {
    setup(2);
    const f = await render();
    await f.type('vd. 145.223.40.253', '5.6.7.8');
    await f.press('Lưu');
    expect(titles(alert)).toEqual(['Đổi IP của tài khoản?']);
    expect(alert.mock.calls[0][1]).toContain('2 tài khoản');
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    expect(buttons.map((b) => b.text)).toEqual(['Huỷ', 'Vẫn đổi']);
    // Vẫn đổi → bước lưu bình thường (chưa phát hiện proxy → hỏi tiếp)
    await ReactTestRenderer.act(async () => buttons[1].onPress?.());
    expect(titles(alert)).toEqual(['Đổi IP của tài khoản?', 'Chưa phát hiện proxy']);
    await ReactTestRenderer.act(async () => f.root.unmount());
  });

  it('đổi cổng hoặc tài khoản proxy cũng hỏi', async () => {
    setup(1);
    const f = await render();
    await f.type('vd. 5823', '1081');
    await f.press('Lưu');
    expect(titles(alert)).toEqual(['Đổi IP của tài khoản?']);
    alert.mockClear();
    await f.type('vd. 5823', '1080');
    await f.type('Để trống nếu proxy không cần', 'u2');
    await f.press('Lưu');
    expect(titles(alert)).toEqual(['Đổi IP của tài khoản?']);
    await ReactTestRenderer.act(async () => f.root.unmount());
  });

  it('chỉ đổi tên gợi nhớ → không hỏi đổi IP', async () => {
    setup(1);
    const f = await render();
    await f.type('Không bắt buộc, vd. Proxy VN 1', 'VN 1');
    await f.press('Lưu');
    expect(titles(alert)).toEqual(['Chưa phát hiện proxy']);
    await ReactTestRenderer.act(async () => f.root.unmount());
  });

  it('proxy chưa có tài khoản → sửa thoải mái, không hỏi đổi IP', async () => {
    setup(0);
    const f = await render();
    await f.type('vd. 145.223.40.253', '5.6.7.8');
    await f.press('Lưu');
    expect(titles(alert)).toEqual(['Chưa phát hiện proxy']);
    await ReactTestRenderer.act(async () => f.root.unmount());
  });
});
