import type { ProxyCheck, TiktokProxy } from '../core';
import type { NativeProxyConfig } from './native';

export type ProxyType = TiktokProxy['type'];

export type ProxyDraft = {
  type: ProxyType;
  host: string;
  port: string;
  username: string;
  password: string;
};

const HOST_RE = /^[A-Za-z0-9.-]{1,253}$|^\[[0-9A-Fa-f:]+\]$/;

/**
 * Đọc chuỗi proxy dán nhanh. Nhận các dạng hay gặp của nhà bán proxy:
 *  host:port · host:port:user:pass · user:pass@host:port · http://user:pass@host:port · socks5://…
 * null nếu không đọc được.
 */
export function parseProxyLine(line: string): Partial<ProxyDraft> | null {
  let s = line.trim();
  if (!s) return null;
  let type: ProxyType | undefined;
  const scheme = s.match(/^([a-z0-9]+):\/\//i);
  if (scheme) {
    const sc = scheme[1].toLowerCase();
    if (sc === 'socks5' || sc === 'socks5h' || sc === 'socks') type = 'socks5';
    else if (sc === 'http' || sc === 'https') type = 'http';
    else return null;
    s = s.slice(scheme[0].length).replace(/\/+$/, '');
  }
  let username = '';
  let password = '';
  let hostPort = s;
  const at = s.lastIndexOf('@');
  if (at >= 0) {
    const cred = s.slice(0, at);
    hostPort = s.slice(at + 1);
    const c = cred.indexOf(':');
    username = c >= 0 ? cred.slice(0, c) : cred;
    password = c >= 0 ? cred.slice(c + 1) : '';
    // Có nhà bán để ngược: host:port@user:pass
    if (!/:\d+$/.test(hostPort) && /:\d+$/.test(cred)) {
      [hostPort, username, password] = [cred, ...splitOnce(s.slice(at + 1))];
    }
  } else {
    const parts = s.split(':');
    if (parts.length >= 4) {
      hostPort = `${parts[0]}:${parts[1]}`;
      username = parts[2];
      password = parts.slice(3).join(':');
    }
  }
  const m = hostPort.match(/^(.+):(\d{1,5})$/);
  if (!m || !HOST_RE.test(m[1])) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return null;
  return { ...(type ? { type } : {}), host: m[1], port: String(port), username, password };
}

const splitOnce = (s: string): [string, string] => {
  const i = s.indexOf(':');
  return i >= 0 ? [s.slice(0, i), s.slice(i + 1)] : [s, ''];
};

/** Lỗi nhập liệu của form (null nếu hợp lệ) */
export function draftError(d: ProxyDraft): string | null {
  const host = d.host.trim();
  if (!host) return 'Nhập máy chủ proxy';
  if (!HOST_RE.test(host)) return 'Máy chủ proxy không hợp lệ';
  const port = Number(d.port);
  if (!/^\d{1,5}$/.test(d.port.trim()) || port < 1 || port > 65535) return 'Cổng phải là số từ 1 đến 65535';
  if (d.password && !d.username.trim()) return 'Có mật khẩu thì cần nhập tài khoản ủy quyền';
  return null;
}

export const proxyAddress = (p: Pick<TiktokProxy, 'host' | 'port'>) => `${p.host}:${p.port}`;

export const typeLabel = (t: ProxyType) => (t === 'socks5' ? 'SOCKS5' : 'HTTP');

/** Tên hiển thị: tên gợi nhớ, hoặc địa chỉ proxy */
export const proxyTitle = (p: TiktokProxy) => p.label?.trim() || proxyAddress(p);

/** "VN" → 🇻🇳 */
export function flagOf(country?: string): string {
  if (!country || !/^[A-Za-z]{2}$/.test(country)) return '';
  const up = country.toUpperCase();
  return String.fromCodePoint(0x1f1e6 + up.charCodeAt(0) - 65, 0x1f1e6 + up.charCodeAt(1) - 65);
}

/** "🇻🇳 145.223.40.253 · Hà Nội · Viettel · 820 ms" */
export function checkSummary(c: ProxyCheck): string {
  if (!c.ok) return c.error ?? 'Proxy không hoạt động';
  const flag = flagOf(c.country);
  const where = [c.city, c.country].filter(Boolean).join(', ');
  const org = c.org?.replace(/^AS\d+\s+/, '');
  return [`${flag ? `${flag} ` : ''}${c.ip ?? '?'}`, where, org, c.ms != null ? `${c.ms} ms` : ''].filter(Boolean).join(' · ');
}

/** Proxy đã lưu → cấu hình cho native (mật khẩu đọc từ Keychain) */
export const nativeConfigOf = (p: TiktokProxy): NativeProxyConfig => ({
  type: p.type,
  host: p.host,
  port: p.port,
  username: p.username || undefined,
  proxyId: p.id,
});

/** Bản nháp trong form → cấu hình cho native (mật khẩu đi thẳng, chưa lưu) */
export const nativeConfigOfDraft = (d: ProxyDraft, proxyId: string, keepPassword: boolean): NativeProxyConfig => ({
  type: d.type,
  host: d.host.trim(),
  port: Number(d.port),
  username: d.username.trim() || undefined,
  // Sửa proxy mà để trống mật khẩu → giữ mật khẩu cũ trong Keychain
  ...(d.password || !keepPassword ? { password: d.password } : {}),
  proxyId,
});
