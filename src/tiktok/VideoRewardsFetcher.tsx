import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { WebViewErrorEvent } from 'react-native-webview/lib/WebViewTypes';
import { parseVideoRewards, type VideoRewardsDaily } from '../core';
import { DESKTOP_MODE, DESKTOP_UA, isLoginUrl, newBridgeEvent, rewardsWatchScript, videoAnalyticsUrl } from './scripts';

export type VideoRewardsResult =
  | { kind: 'ok'; data: VideoRewardsDaily }
  | { kind: 'expired' }
  | { kind: 'error'; message: string };

/** Trang phân tích video thường gọi thu nhập sau 3–4 giây; chờ tối đa bấy nhiêu */
const TIMEOUT_MS = 30_000;
const TIMEOUT_MSG = 'TikTok Studio không trả thu nhập theo ngày của video này (hết thời gian chờ). Thử lại sau.';
const BAD_MSG = 'Không đọc được thu nhập theo ngày từ TikTok Studio. Thử lại sau.';

/**
 * WebView ẩn: mở trang phân tích của MỘT video trong TikTok Studio (như người dùng bấm vào video trong Studio), chờ
 * trang tự gọi thu nhập theo ngày rồi đọc lại đúng request đó (scripts.ts rewardsWatchScript). Chạy trong kho
 * WebView của tài khoản – proxy phải gắn xong TRƯỚC khi mount (store.loadVideoRewards). Gọi onDone đúng một lần.
 */
export function VideoRewardsFetcher({
  dataStoreId,
  videoId,
  onDone,
}: {
  /** UUID kho dữ liệu WebView của tài khoản (native.ts storeIdOf) */
  dataStoreId: string;
  videoId: string;
  onDone: (r: VideoRewardsResult) => void;
}) {
  const web = useRef<React.ElementRef<typeof WebView>>(null);
  const ev = useRef(newBridgeEvent()).current;
  const url = useRef(videoAnalyticsUrl(videoId)).current;
  const finished = useRef(false);
  const injected = useRef(false);
  const started = useRef(Date.now());

  const finish = (r: VideoRewardsResult) => {
    if (finished.current) return;
    finished.current = true;
    if (__DEV__) console.log(`[VideoRewards] ${r.kind} ${Date.now() - started.current}ms`, r.kind === 'ok' ? `${r.data.days.length} ngày` : '');
    onDone(r);
  };

  useEffect(() => {
    const t = setTimeout(() => finish({ kind: 'error', message: TIMEOUT_MSG }), TIMEOUT_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: { type?: string; body?: unknown };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'rewards') {
      let body: unknown = null;
      try {
        body = JSON.parse(String(msg.body ?? ''));
      } catch {}
      const data = parseVideoRewards(body);
      finish(data ? { kind: 'ok', data } : { kind: 'error', message: BAD_MSG });
    } else if (msg.type === 'rewardsError') {
      finish({ kind: 'error', message: BAD_MSG });
    }
  };

  return (
    <View style={styles.hidden} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WebView
        ref={web}
        style={styles.web}
        source={{ uri: url }}
        contentMode={DESKTOP_MODE}
        userAgent={DESKTOP_UA}
        dataStoreIdentifier={dataStoreId}
        // WebRTC gửi STUN bằng UDP, không qua proxy của kho → lộ IP thật (đã đo). Tắt hẳn (xem bản vá webview).
        webRTCDisabled
        isolatedBridgeEvent={ev}
        onMessage={onMessage}
        webviewDebuggingEnabled={__DEV__}
        onLoadEnd={(e) => {
          // Chèn đúng một lần, khi đã ở trang phân tích video (script tự đợi request của trang, kể cả đã xong trước đó)
          if (injected.current || !e.nativeEvent.url.includes('/tiktokstudio/analytics/')) return;
          injected.current = true;
          web.current?.injectJavaScript(rewardsWatchScript(ev, videoId));
        }}
        onNavigationStateChange={(nav: WebViewNavigation) => {
          if (isLoginUrl(nav.url)) finish({ kind: 'expired' });
        }}
        onError={(e: WebViewErrorEvent) => finish({ kind: 'error', message: e.nativeEvent.description || 'Lỗi tải trang' })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Như StudioRefresher: kích thước màn hình desktop, nằm trong khung cửa sổ, gần như vô hình, không nhận chạm
  hidden: { position: 'absolute', left: 0, top: 0, width: 1280, height: 900, opacity: 0.01 },
  web: { flex: 1 },
});
