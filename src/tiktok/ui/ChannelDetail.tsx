import React, { useEffect, useRef, useState } from 'react';
import { Modal, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { dateKey, type ChannelStats, type TiktokAccount } from '../../core';
import { ChannelCard } from './ChannelCard';
import { useTiktok } from '../store';
import { MonthPicker } from './MonthPicker';
import { createReachEnd } from './reachEnd';
import { VideoList } from './VideoList';
import { Btn, C } from './theme';

/** Màn chi tiết một kênh: đầy đủ như thẻ kênh ở bản desktop (chọn ngày/tháng, view, RPM, video lỗi, Studio…) */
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
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <View style={s.head}>
          <Text style={s.title}>Chi tiết kênh</Text>
          <MonthPicker now={now} />
          <Btn label="Đóng" small onPress={onClose} />
        </View>
        {visible && (
          <ScrollView contentContainerStyle={s.body} scrollEventThrottle={100} onScroll={(e) => reach.onScroll(e.nativeEvent)}>
            <ChannelCard account={account} stats={stats} monthLabel={monthLabel} today={dateKey(now)} now={now} />
            <VideoList accountId={account.id} monthLabel={monthLabel} loadMoreTick={endTick} />
          </ScrollView>
        )}
      </SafeAreaView>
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
});
