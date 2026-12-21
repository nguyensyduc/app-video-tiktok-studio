import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { dateKey, type ChannelStats, type TiktokAccount } from '../../core';
import { ChannelCard } from './ChannelCard';
import { useTiktok } from '../store';
import { MonthPicker } from './MonthPicker';
import { createReachEnd } from './reachEnd';
import { VideoDetail } from './VideoDetail';
import { VideoList } from './VideoList';
import { Btn, C } from './theme';

/**
 * Màn chi tiết một kênh: đầy đủ như thẻ kênh ở bản desktop (chọn ngày/tháng, view, RPM, video lỗi, Studio…).
 * Bấm vào một video → màn VideoDetail trượt từ phải sang (như đẩy màn trên iOS); quay lại bằng nút ‹ hoặc vuốt từ mép
 * trái. Màn kênh vẫn giữ nguyên bên dưới nên quay lại đúng chỗ đang cuộn.
 */
export function ChannelDetail({
  account,
  stats,
  monthLabel,
  now,
  onClose,
}: {
  /** undefined → đóng (vd. vừa xoá tài khoản) */
  account?: TiktokAccount;
  stats?: ChannelStats;
  monthLabel: string;
  now: number;
  onClose: () => void;
}) {
  const visible = !!account && !!stats;
  const month = useTiktok((st) => st.month);
  /** Tăng mỗi lần cuộn tới cuối → VideoList hiện thêm video */
  const [endTick, setEndTick] = useState(0);
  const reach = useRef(createReachEnd(() => setEndTick((t) => t + 1))).current;
  // Danh sách đổi → bỏ khoá chiều cao cũ (nội dung có thể ngắn lại)
  useEffect(() => reach.reset(), [reach, month, account?.id]);

  const { width } = useWindowDimensions();
  const [videoId, setVideoId] = useState<string | null>(null);
  /** 0: màn video ở ngoài mép phải, 1: đã mở hẳn */
  const slide = useRef(new Animated.Value(0)).current;
  const openVideo = (id: string) => {
    setVideoId(id);
    slide.setValue(0);
    Animated.timing(slide, { toValue: 1, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };
  const back = () =>
    Animated.timing(slide, { toValue: 0, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(
      ({ finished }) => finished && setVideoId(null),
    );
  // Đổi kênh / đóng màn → bỏ màn video
  useEffect(() => setVideoId(null), [account?.id, visible]);
  /** Vuốt từ mép trái màn video để quay lại */
  const edge = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dx > 8 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderMove: (_, g) => slide.setValue(Math.min(1, Math.max(0, 1 - g.dx / width))),
      onPanResponderRelease: (_, g) => {
        if (g.dx > width * 0.35 || g.vx > 0.5) back();
        else Animated.spring(slide, { toValue: 1, useNativeDriver: true, bounciness: 0 }).start();
      },
      onPanResponderTerminate: () => Animated.spring(slide, { toValue: 1, useNativeDriver: true, bounciness: 0 }).start(),
    }),
  ).current;
  const close = () => (videoId ? back() : onClose());

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={s.root}>
        <Animated.View
          style={[s.root, { transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, -width * 0.3] }) }] }]}
          importantForAccessibility={videoId ? 'no-hide-descendants' : 'auto'}
          accessibilityElementsHidden={!!videoId}>
          <SafeAreaView style={s.root}>
            <View style={s.head}>
              <Text style={s.title}>Chi tiết kênh</Text>
              <MonthPicker now={now} />
              <Btn label="Đóng" small onPress={onClose} />
            </View>
            {visible && (
              <ScrollView contentContainerStyle={s.body} scrollEventThrottle={100} onScroll={(e) => reach.onScroll(e.nativeEvent)}>
                <ChannelCard account={account} stats={stats} monthLabel={monthLabel} today={dateKey(now)} now={now} />
                <VideoList accountId={account.id} monthLabel={monthLabel} loadMoreTick={endTick} onOpen={openVideo} />
              </ScrollView>
            )}
          </SafeAreaView>
        </Animated.View>
        {visible && videoId && (
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              s.page,
              { transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) }] },
            ]}>
            <SafeAreaView style={s.root}>
              <VideoDetail accountId={account.id} videoId={videoId} onBack={back} />
            </SafeAreaView>
            <View style={s.edge} {...edge.panHandlers} />
          </Animated.View>
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  title: { flex: 1, color: C.text, fontSize: 16, fontWeight: '700' },
  body: { padding: 12, paddingBottom: 40 },
  page: { backgroundColor: C.bg, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: -4, height: 0 } },
  /** Dải mép trái nhận cử chỉ vuốt quay lại (không che nội dung bên trong) */
  edge: { position: 'absolute', left: 0, top: 60, bottom: 0, width: 22 },
});
