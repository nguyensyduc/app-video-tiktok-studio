import React, { useState } from 'react';
import { Modal, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import WebView from 'react-native-webview';
import { DESKTOP_UA, MONETIZATION, isLoginUrl } from './scripts';

/** Cửa sổ TikTok Studio hiện ra để đăng nhập. Cookie được WKWebView lưu lại cho các lần làm mới sau. */
export function LoginModal({ visible, onClose }: { visible: boolean; onClose: (loggedIn: boolean) => void }) {
  const [url, setUrl] = useState(MONETIZATION);
  const onStudio = !isLoginUrl(url) && url.includes('/tiktokstudio');
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => onClose(onStudio)}>
      <SafeAreaView style={styles.root}>
        <View style={styles.bar}>
          <Text style={styles.title} numberOfLines={1}>
            {onStudio ? 'Đã vào TikTok Studio – bấm Xong' : 'Đăng nhập TikTok'}
          </Text>
          <Pressable style={styles.done} onPress={() => onClose(onStudio)}>
            <Text style={styles.doneText}>Xong</Text>
          </Pressable>
        </View>
        {visible && (
          <WebView
            source={{ uri: MONETIZATION }}
            userAgent={DESKTOP_UA}
            sharedCookiesEnabled
            onNavigationStateChange={(n) => setUrl(n.url)}
            setSupportMultipleWindows={false}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ddd' },
  title: { flex: 1, fontSize: 15, fontWeight: '600', color: '#111' },
  done: { paddingHorizontal: 14, paddingVertical: 7, backgroundColor: '#ff3b6b', borderRadius: 8 },
  doneText: { color: '#fff', fontWeight: '600' },
});
