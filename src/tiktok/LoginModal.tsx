import React, { useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import WebView from 'react-native-webview';
import { DESKTOP_MODE, DESKTOP_UA, MONETIZATION, isLoginUrl, newBridgeEvent } from './scripts';

/**
 * Cửa sổ TikTok Studio của một tài khoản (giống openStudio ở bản desktop): đăng nhập lần đầu, đăng nhập lại
 * hoặc xem Studio trực tiếp. Cookie nằm trong kho WebView riêng của tài khoản (dataStoreId).
 */
export function LoginModal({
  visible,
  label,
  dataStoreId,
  onClose,
}: {
  visible: boolean;
  label: string;
  dataStoreId: string;
  onClose: (onStudio: boolean) => void;
}) {
  const web = useRef<React.ElementRef<typeof WebView>>(null);
  /** Theo dõi điều hướng trong world riêng (trang không thấy window.webkit, history không bị sửa) – xem scripts.ts */
  const bridgeEvent = useRef(newBridgeEvent()).current;
  const [url, setUrl] = useState(MONETIZATION);
  const [canBack, setCanBack] = useState(false);
  const [loading, setLoading] = useState(true);
  const onStudio = !isLoginUrl(url) && url.includes('/tiktokstudio');

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => onClose(onStudio)}>
      <SafeAreaView style={styles.root}>
        <View style={styles.bar}>
          <Pressable
            style={[styles.iconBtn, !canBack && styles.disabled]}
            disabled={!canBack}
            onPress={() => web.current?.goBack()}
            accessibilityLabel="Quay lại trang trước">
            <Text style={styles.icon}>‹</Text>
          </Pressable>
          <View style={styles.titleBox}>
            <Text style={styles.title} numberOfLines={1}>
              {label}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {onStudio ? 'Đã vào TikTok Studio – xem xong bấm Xong' : 'Đăng nhập TikTok (nên dùng mã QR)'}
            </Text>
          </View>
          {loading && <ActivityIndicator size="small" color="#888" />}
          <Pressable
            style={styles.iconBtn}
            onPress={() => web.current?.reload()}
            accessibilityLabel="Tải lại trang">
            <Text style={styles.icon}>↻</Text>
          </Pressable>
          <Pressable style={styles.done} onPress={() => onClose(onStudio)}>
            <Text style={styles.doneText}>Xong</Text>
          </Pressable>
        </View>
        {visible && (
          <WebView
            ref={web}
            source={{ uri: MONETIZATION }}
            contentMode={DESKTOP_MODE}
            userAgent={DESKTOP_UA}
            dataStoreIdentifier={dataStoreId}
            // WebRTC gửi STUN bằng UDP, không qua proxy của kho → lộ IP thật (đã đo). Tắt hẳn (xem bản vá webview).
            webRTCDisabled
            isolatedBridgeEvent={bridgeEvent}
            webviewDebuggingEnabled={__DEV__}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onNavigationStateChange={(n) => {
              setUrl(n.url);
              setCanBack(n.canGoBack);
            }}
            setSupportMultipleWindows={false}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#ddd',
  },
  iconBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  icon: { fontSize: 22, color: '#111' },
  disabled: { opacity: 0.25 },
  titleBox: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: '600', color: '#111' },
  sub: { fontSize: 12, color: '#666' },
  done: { paddingHorizontal: 14, paddingVertical: 7, backgroundColor: '#ff3b6b', borderRadius: 8 },
  doneText: { color: '#fff', fontWeight: '600' },
});
