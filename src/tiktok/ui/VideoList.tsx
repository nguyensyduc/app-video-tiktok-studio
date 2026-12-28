import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { shownRpm, videoCounts, videosOfMonth, type VideoStat } from '../../core';
import { ago, compactNumber, dateTime, money } from '../format';
import { useTiktok } from '../store';
import { thumbUri } from '../thumbs';
import { CommentIcon, EyeIcon, HeartIcon } from './icons';
import { C, Pill, RADIUS, ui, type Tone } from './theme';

/** Mỗi lần hiện thêm bấy nhiêu video */
export const PAGE_SIZE = 10;

/** RPM của TikTok (2 chữ số như Studio); số tự tính (video tháng trước TikTok không có RPM) → "≈ …"; không có → "—" */
export const rpmText = (r: ReturnType<typeof shownRpm>, currency: string) =>
  r ? `${money(r.value, currency, r.approx ? 4 : 2)}` : '—';

/** Giải thích RPM – dùng chung cho danh sách video và màn chi tiết */
export const RPM_NOTE =
  'RPM là RPM của TikTok (trên lượt xem đủ điều kiện, như trang thu nhập của video trong Studio). TikTok chỉ có RPM ' +
  'cho video còn mới: video đăng tháng này chưa có thì hiện —, video tháng trước hiện ≈ thu nhập ÷ tổng lượt xem × ' +
  '1000 (thấp hơn RPM của TikTok vì tính cả lượt xem không đủ điều kiện).';

export const VIDEO_STATUS: Record<VideoStat['status'], { text: string; tone: Tone }> = {
  eligible: { text: 'Đủ điều kiện', tone: 'ok' },
  disqualified: { text: 'Bị loại', tone: 'err' },
  // Bài đăng mới (tab Bài đăng): TikTok chưa đưa vào Creator Rewards (trễ 1–2 ngày), chưa có thu nhập
  unknown: { text: 'Chờ số liệu', tone: '' },
};

/**
 * Video Creator Rewards đăng trong tháng đang chọn (store.month, dùng chung MonthPicker). Số liệu là tổng từ lúc
 * đăng tới lần làm mới gần nhất. Không có nút mở video: Safari / app TikTok mở bằng IP thật, không qua proxy.
 * Hiện 10 video, cuộn tới cuối thì hiện thêm 10 (loadMoreTick – ChannelDetail + reachEnd.ts chống gọi dồn).
 * Video đã lưu sẵn trong máy: hiện thêm không gọi mạng.
 * Bấm vào một video → onOpen (ChannelDetail mở màn VideoDetail: thu nhập 7 ngày đầu sau khi đăng).
 */
export function VideoList({
  accountId,
  monthLabel,
  loadMoreTick = 0,
  onOpen,
}: {
  accountId: string;
  monthLabel: string;
  /** Tăng 1 mỗi lần màn chứa cuộn tới cuối */
  loadMoreTick?: number;
  /** Bấm vào một video */
  onOpen?: (videoId: string) => void;
}) {
  const data = useTiktok((s) => s.state?.data[accountId]);
  const month = useTiktok((s) => s.month);
  const videos = videosOfMonth(data, month);
  const cur = data?.currency ?? 'USD';
  const rewards = videos.map((v) => videoCounts(v).rewards);
  const total = rewards.reduce<number>((sum, r) => sum + (r ?? 0), 0);
  const hasRewards = rewards.some((r) => r != null);
  const updated = videos.reduce((m, v) => Math.max(m, v.updatedAt), 0);
  const [shown, setShown] = useState(PAGE_SIZE);
  // Đổi tháng / kênh → quay lại 10 video đầu
  useEffect(() => setShown(PAGE_SIZE), [accountId, month]);
  // Cuộn tới cuối → thêm 10, không vượt quá số video (bỏ qua giá trị lúc mới mở)
  const count = useRef(videos.length);
  count.current = videos.length;
  const seenTick = useRef(loadMoreTick);
  useEffect(() => {
    if (loadMoreTick === seenTick.current) return;
    seenTick.current = loadMoreTick;
    setShown((n) => Math.max(n, Math.min(n + PAGE_SIZE, count.current)));
  }, [loadMoreTick]);
  const left = videos.length - shown;
  // Video đang hiện mà còn "Chờ số liệu" → đọc ngầm trạng thái (store bỏ qua video vừa đọc, tài khoản đang làm mới…)
  const waiting = videos
    .slice(0, shown)
    .filter((v) => v.status === 'unknown')
    .map((v) => v.id)
    .join(',');
  useEffect(() => {
    if (waiting) useTiktok.getState().checkVideoStatuses(accountId, waiting.split(','));
  }, [accountId, waiting]);

  return (
    <View style={s.card}>
      <View style={s.head}>
        <Text style={ui.label}>Video đăng {monthLabel.toLowerCase()}</Text>
        {videos.length > 0 && (
          <Text style={ui.muted}>
            {videos.length} video{hasRewards ? ` · ${money(total, cur)}` : ''}
          </Text>
        )}
      </View>
      {videos.length === 0 ? (
        <Text style={ui.hint}>
          {data?.videos.length
            ? 'Không có video nào đăng trong tháng này (hoặc tháng này cũ hơn lần đọc xa nhất).'
            : 'Chưa có dữ liệu video – bấm Làm mới.'}
        </Text>
      ) : (
        <>
          <Text style={[ui.hint, s.note]}>
            Lượt xem và thu nhập là tổng từ lúc đăng tới lần làm mới gần nhất ({ago(updated)}), không phải riêng trong
            tháng – nên tổng ở đây khác doanh thu tháng. {RPM_NOTE}
          </Text>
          {videos.slice(0, shown).map((v, i) => (
            <VideoRow key={v.id} v={v} currency={cur} first={i === 0} onPress={onOpen && (() => onOpen(v.id))} />
          ))}
          {left > 0 ? (
            <Text style={[ui.hint, s.more]}>Kéo xuống để xem thêm · còn {left} video</Text>
          ) : (
            videos.length > PAGE_SIZE && <Text style={[ui.hint, s.more]}>Đã hiện hết {videos.length} video</Text>
          )}
        </>
      )}
    </View>
  );
}

function VideoRow({ v, currency, first, onPress }: { v: VideoStat; currency: string; first: boolean; onPress?: () => void }) {
  /** Đang đọc API thu nhập của video (trạng thái, thu nhập, RPM) – kiểm tra sau làm mới hoặc đọc ngầm */
  const checking = useTiktok((st) => !!st.checkingVideos[v.id]);
  const uri = thumbUri(v.thumbFile);
  const rpm = shownRpm(v);
  const st = VIDEO_STATUS[v.status];
  const n = videoCounts(v);
  return (
    <View style={!first && s.sep}>
      <Pressable
        style={({ pressed }) => [s.item, pressed && s.pressed]}
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole="button"
        accessibilityHint="Mở chi tiết video: thu nhập theo ngày trong 7 ngày đầu sau khi đăng">
        {/* Ảnh bìa là file trong máy, đã tải qua proxy của tài khoản. Không cho <Image> tải link CDN (lộ IP thật). */}
        {uri ? <Image source={{ uri }} style={s.thumb} accessibilityIgnoresInvertColors /> : <View style={s.thumb} />}
        <View style={s.body}>
          <Text style={[s.title, !v.title && s.dim]} numberOfLines={2}>
            {v.title || v.id}
          </Text>
          <Text style={ui.sub}>{dateTime(v.publishedAt)}</Text>
          <View style={s.statsRow}>
            <Stat icon={<EyeIcon />} value={n.views} label="Lượt xem" />
            <Stat icon={<HeartIcon />} value={n.likes} label="Lượt tim" />
            <Stat icon={<CommentIcon />} value={n.comments} label="Bình luận" />
          </View>
          <View style={s.statusRow}>
            <Pill text={st.text} tone={st.tone} small />
            {checking && <ActivityIndicator size="small" color={C.text3} accessibilityLabel="Đang kiểm tra trạng thái video" />}
          </View>
          <View style={s.moneyRow}>
            <Text style={s.money}>{money(n.rewards, currency)}</Text>
            <Text style={ui.muted}>
              RPM {rpmText(rpm, currency)}
            </Text>
          </View>
        </View>
        {onPress && <Text style={s.chevron}>›</Text>}
      </Pressable>
    </View>
  );
}

function Stat({ icon, value, label }: { icon: React.ReactNode; value: number | undefined; label: string }) {
  const text = compactNumber(value);
  return (
    <View style={s.stat} accessible accessibilityLabel={`${label}: ${value == null ? 'không có số liệu' : text}`}>
      <View style={s.bubble}>{icon}</View>
      <Text style={[s.statText, value == null && s.statNone]}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { marginTop: 12, padding: 14, borderRadius: RADIUS, backgroundColor: C.bg2, borderWidth: 1, borderColor: C.line, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  note: { marginBottom: 4 },
  more: { marginTop: 4, textAlign: 'center' },
  item: { flexDirection: 'row', paddingVertical: 10, gap: 12 },
  pressed: { opacity: 0.7 },
  chevron: { alignSelf: 'center', color: C.text3, fontSize: 24, lineHeight: 26 },
  sep: { borderTopWidth: 1, borderColor: C.line },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  thumb: { width: 54, height: 96, borderRadius: 6, backgroundColor: C.bg4 },
  body: { flex: 1, minWidth: 0, gap: 4 },
  title: { color: C.text, fontSize: 13.5, lineHeight: 19 },
  dim: { color: C.text3 },
  statsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 6 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  /** Vòng tròn nền của icon – màu trùng `hole` mặc định trong icons.tsx */
  bubble: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.bg4, alignItems: 'center', justifyContent: 'center' },
  statText: { color: C.text2, fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  statNone: { color: C.text3 },
  moneyRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  money: { color: C.text, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
