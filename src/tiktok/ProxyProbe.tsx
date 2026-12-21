import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { WebViewErrorEvent, WebViewHttpErrorEvent } from 'react-native-webview/lib/WebViewTypes';
import type { ProxyCheck } from '../core';
import { applyProxy, probeStoreIdOf, removeProbeStore, type NativeProxyConfig } from './native';

/** Trang trả IP (JSON). Trang đầu có cả nước/thành phố/nhà mạng; lỗi thì thử trang sau. */
const PAGES = ['https://ipinfo.io/json', 'https://api.ipify.org?format=json'];
const TIMEOUT_MS = 25_000;
const READ_BODY = 'window.ReactNativeWebView.postMessage(document.body ? document.body.innerText : ""); true;';

/** Mô tả dễ hiểu cho lỗi mạng hay gặp khi proxy hỏng */
function explain(desc: string, code?: number): string {
  if (code === 407 || /407/.test(desc)) return 'Sai tài khoản hoặc mật khẩu proxy (407)';
  if (/authentication/i.test(desc)) return 'Proxy không nhận tài khoản/mật khẩu (với loại HTTP: WebView iOS không hỗ trợ, hãy chọn SOCKS5)';
  if (code === -1001 || /timed out/i.test(desc)) return 'Proxy không phản hồi (hết thời gian chờ)';
  if (code === -1004 || /could not connect|connection refused/i.test(desc)) return 'Không kết nối được tới proxy (sai máy chủ/cổng hoặc proxy đang tắt)';
  if (code === 310 || /proxy/i.test(desc)) return `Proxy từ chối kết nối: ${desc}`;
  return desc || 'Không tải được trang kiểm tra qua proxy';
}

/**
 * Kiểm tra proxy bằng chính WebView (cùng đường mạng TikTok Studio sẽ dùng): gắn proxy cho một kho tạm,
 * mở trang xem IP, đọc IP/nước. Kho tạm bị xoá khi xong. Gọi onDone đúng một lần.
 */
export function ProxyProbe({
  proxyId,
  config,
  onDone,
}: {
  proxyId: string;
  config: NativeProxyConfig;
  onDone: (r: ProxyCheck) => void;
}) {
  const storeId = probeStoreIdOf(proxyId);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState(0);
  const started = useRef(Date.now());
  const done = useRef(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const finish = (r: Omit<ProxyCheck, 'at'>) => {
    if (done.current) return;
    done.current = true;
    doneRef.current({ ...r, at: Date.now() });
  };

  useEffect(() => {
    let alive = true;
    applyProxy(storeId, config).then(
      () => {
        if (!alive) return;
        started.current = Date.now();
        setReady(true);
      },
      (e: unknown) => finish({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
    const t = setTimeout(() => finish({ ok: false, error: 'Proxy không phản hồi sau 25 giây' }), TIMEOUT_MS);
    return () => {
      alive = false;
      clearTimeout(t);
      // Đợi WebView đóng hẳn rồi mới xoá kho tạm
      setTimeout(() => removeProbeStore(proxyId), 1500);
    };
    // config chỉ đọc một lần lúc bắt đầu kiểm tra
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId]);

  const next = (error: string) => {
    if (page + 1 < PAGES.length) setPage(page + 1);
    else finish({ ok: false, error });
  };

  const onMessage = (e: WebViewMessageEvent) => {
    const ms = Date.now() - started.current;
    try {
      const j = JSON.parse(e.nativeEvent.data) as Record<string, unknown>;
      const str = (k: string, max: number) => (typeof j[k] === 'string' && j[k] ? String(j[k]).slice(0, max) : undefined);
      const ip = str('ip', 64);
      if (!ip) throw new Error('no ip');
      finish({ ok: true, ms, ip, country: str('country', 8), city: str('city', 80), org: str('org', 120) });
    } catch {
      next('Trang kiểm tra trả nội dung lạ – proxy có thể đang chặn hoặc sửa trang');
    }
  };

  if (!ready) return null;
  return (
    <View style={s.hidden} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WebView
        key={page}
        style={s.web}
        source={{ uri: PAGES[page] }}
        dataStoreIdentifier={storeId}
        // Như mọi WebView khác của app: WebRTC gửi STUN bằng UDP, không qua proxy → tắt hẳn
        webRTCDisabled
        injectedJavaScript={READ_BODY}
        onMessage={onMessage}
        cacheEnabled={false}
        onHttpError={(e: WebViewHttpErrorEvent) => {
          const code = e.nativeEvent.statusCode;
          if (code === 407) finish({ ok: false, error: explain('', 407) });
          else next(`Trang kiểm tra trả lỗi HTTP ${code}`);
        }}
        onError={(e: WebViewErrorEvent) => finish({ ok: false, error: explain(e.nativeEvent.description, e.nativeEvent.code) })}
      />
    </View>
  );
}

const s = StyleSheet.create({
  hidden: { position: 'absolute', left: 0, top: 0, width: 320, height: 240, opacity: 0.01 },
  web: { flex: 1 },
});
