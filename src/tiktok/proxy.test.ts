import { TiktokStateSchema } from '../core';
import { checkSummary, draftError, flagOf, parseProxyLine } from './proxy';

describe('parseProxyLine', () => {
  it('host:port:user:pass (định dạng nhà bán proxy)', () => {
    expect(parseProxyLine('1.2.3.4:5823:user:pa:ss')).toEqual({ host: '1.2.3.4', port: '5823', username: 'user', password: 'pa:ss' });
  });
  it('host:port', () => {
    expect(parseProxyLine(' proxy.example.com:8080 ')).toEqual({ host: 'proxy.example.com', port: '8080', username: '', password: '' });
  });
  it('user:pass@host:port và scheme', () => {
    expect(parseProxyLine('socks5://u:p@1.2.3.4:1080')).toEqual({ type: 'socks5', host: '1.2.3.4', port: '1080', username: 'u', password: 'p' });
    expect(parseProxyLine('http://u:p@1.2.3.4:3128/')).toEqual({ type: 'http', host: '1.2.3.4', port: '3128', username: 'u', password: 'p' });
  });
  it('host:port@user:pass', () => {
    expect(parseProxyLine('1.2.3.4:3128@u:pw')).toEqual({ host: '1.2.3.4', port: '3128', username: 'u', password: 'pw' });
  });
  it('từ chối chuỗi sai', () => {
    expect(parseProxyLine('')).toBeNull();
    expect(parseProxyLine('1.2.3.4')).toBeNull();
    expect(parseProxyLine('1.2.3.4:99999')).toBeNull();
    expect(parseProxyLine('ftp://1.2.3.4:21')).toBeNull();
    expect(parseProxyLine('bad host:80')).toBeNull();
  });
});

describe('draftError', () => {
  const ok = { type: 'socks5' as const, host: '1.2.3.4', port: '5823', username: 'u', password: 'p' };
  it('hợp lệ', () => expect(draftError(ok)).toBeNull());
  it('thiếu / sai', () => {
    expect(draftError({ ...ok, host: '' })).toMatch(/máy chủ/i);
    expect(draftError({ ...ok, port: '0' })).toMatch(/Cổng/);
    expect(draftError({ ...ok, username: '' })).toMatch(/tài khoản/);
  });
});

it('flagOf / checkSummary', () => {
  expect(flagOf('jp')).toBe('🇯🇵');
  expect(flagOf(undefined)).toBe('');
  expect(checkSummary({ ok: true, at: 0, ms: 820, ip: '1.2.3.4', country: 'JP', city: 'Tokyo', org: 'AS396356 Latitude.sh' })).toBe(
    '🇯🇵 1.2.3.4 · Tokyo, JP · Latitude.sh · 820 ms',
  );
  expect(checkSummary({ ok: false, at: 0, error: 'x' })).toBe('x');
});

it('state cũ (chưa có proxy) vẫn đọc được', () => {
  const old = { version: 1, accounts: [{ id: 'abcdefabcdef', label: 'Kênh 1', status: 'ok', pages: [] }], data: {} };
  const p = TiktokStateSchema.safeParse(old);
  expect(p.success).toBe(true);
  expect(p.success && p.data.proxies).toEqual([]);
  expect(p.success && p.data.accounts[0].proxyId).toBeUndefined();
});
