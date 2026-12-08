/**
 * TikTok Creator Rewards trên iOS: nhiều tài khoản, đăng nhập trong WebView (kho cookie riêng từng tài khoản),
 * đọc số liệu từ trang Monetization của TikTok Studio – dùng chung parser/metrics với bản desktop (MyEditor).
 */
import 'react-native-url-polyfill/auto';
import React from 'react';
import { SafeAreaView, StatusBar, StyleSheet } from 'react-native';
import { ChannelsScreen } from './src/tiktok/ui/ChannelsScreen';
import { C } from './src/tiktok/ui/theme';

export default function App() {
  return (
    <SafeAreaView style={s.root}>
      <StatusBar barStyle="light-content" />
      <ChannelsScreen />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
});
