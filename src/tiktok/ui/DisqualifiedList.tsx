import React from 'react';
import { Alert, FlatList, Image, Modal, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import type { DisqualifiedVideo } from '../../core';
import { dateTime } from '../format';
import { copyText } from '../native';
import { Btn, C, ui } from './theme';

/** Danh sách video bị loại 30 ngày (bản desktop: components/tiktok/DisqualifiedList.tsx) */
export function DisqualifiedList({
  title,
  videos,
  visible,
  onClose,
}: {
  title: string;
  videos: DisqualifiedVideo[];
  visible: boolean;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <View style={s.head}>
          <View style={s.headText}>
            <Text style={s.title}>Video bị loại 30 ngày qua</Text>
            <Text style={ui.muted} numberOfLines={1}>
              {title}
            </Text>
          </View>
          <Btn label="Đóng" small onPress={onClose} />
        </View>
        {videos.length === 0 ? (
          <Text style={[ui.hint, s.pad]}>Không có video nào bị loại khỏi Creator Rewards trong 30 ngày gần nhất.</Text>
        ) : (
          <FlatList
            data={videos}
            keyExtractor={(v) => v.id}
            contentContainerStyle={s.list}
            ListHeaderComponent={
              <Text style={[ui.hint, s.note]}>
                TikTok Studio bản web không cho biết ngày video bị loại. Lần đọc đầu tiên app lấy ngày đăng video (đánh dấu *),
                các lần sau lấy lúc app phát hiện video bị loại.
              </Text>
            }
            ItemSeparatorComponent={Separator}
            renderItem={({ item: v }) => (
              <View style={s.item}>
                {/* Ảnh bìa đã tải sẵn (data URL). Không cho <Image> tải link CDN: không đi qua proxy → lộ IP thật */}
                {v.thumb ? <Image source={{ uri: v.thumb }} style={s.thumb} accessibilityIgnoresInvertColors /> : <View style={s.thumb} />}
                <View style={s.body}>
                  <Text style={s.date}>
                    {dateTime(v.disqualifiedAt)}
                    {v.approx ? ' *' : ''}
                    <Text style={ui.sub}>{v.approx ? '  ước tính theo ngày đăng' : '  lúc app phát hiện'}</Text>
                  </Text>
                  <Text style={[s.videoTitle, !v.title && s.dim]} numberOfLines={3}>
                    {v.title || v.id}
                  </Text>
                  {!!v.reason && <Text style={s.reason}>Lý do: {v.reason}</Text>}
                  {/* Chỉ chép link (như desktop). Không mở bằng Safari / app TikTok, không dùng bảng chia sẻ của iOS:
                      cả hai đều tải trang bằng IP thật, không qua proxy của tài khoản */}
                  {!!v.url && (
                    <View style={s.actions}>
                      <Btn label="Chép link video" small onPress={() => copyLink(v.url!)} />
                    </View>
                  )}
                </View>
              </View>
            )}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

async function copyLink(url: string) {
  Alert.alert((await copyText(url)) ? 'Đã chép link video' : 'Không chép được link');
}

function Separator() {
  return <View style={s.sep} />;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg2 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  headText: { flex: 1, minWidth: 0 },
  title: { color: C.text, fontSize: 16, fontWeight: '700' },
  pad: { padding: 16 },
  list: { padding: 16, paddingBottom: 40 },
  note: { marginBottom: 12 },
  item: { flexDirection: 'row', paddingVertical: 10, gap: 12 },
  thumb: { width: 54, height: 96, borderRadius: 6, backgroundColor: C.bg4 },
  body: { flex: 1, minWidth: 0, gap: 4 },
  sep: { height: 1, backgroundColor: C.line },
  date: { color: C.text2, fontSize: 12.5, fontVariant: ['tabular-nums'] },
  videoTitle: { color: C.text, fontSize: 13.5, lineHeight: 19 },
  dim: { color: C.text3 },
  reason: { color: C.text2, fontSize: 12.5 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
});
