import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { money } from '../format';
import { C } from './theme';

const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
/** Chiều cao cột cao nhất; khung cột cao hơn 18 để chừa chỗ cho nhãn số trên đỉnh cột */
const MAX_BAR = 54;

export function dayLabel(date: string, today: string, short = false) {
  if (date === today) return 'Hôm nay';
  const [y, m, d] = date.split('-').map(Number);
  const dm = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
  return short ? dm : `${WEEKDAY[new Date(y, m - 1, d).getDay()]} ${dm}`;
}

export type DayRevenue = { date: string; revenue: number | null };

/**
 * Biểu đồ cột doanh thu 5 ngày (bản desktop: components/tiktok/RecentBars.tsx).
 * Ngày TikTok chưa có số (thường là hôm nay) vẽ khung nét đứt, không phải cột 0.
 * Số của ngày mới nhất có dữ liệu ghi thẳng trên cột; chạm vào cột khác để xem số của ngày đó
 * (thay cho tooltip khi rê chuột ở desktop).
 */
export function RecentBars({
  days,
  currency,
  today,
  short,
  showByDefault = 'latest',
  format,
  title = 'Doanh thu theo ngày',
}: {
  days: DayRevenue[];
  currency: string;
  today: string;
  /** Nhãn ngày chỉ có ngày/tháng (biểu đồ nhiều cột, cột hẹp) */
  short?: boolean;
  /** Chưa chạm cột nào thì ghi số của: ngày mới nhất có số (mặc định) / ngày cao nhất */
  showByDefault?: 'latest' | 'max';
  /** Cách ghi số (mặc định: tiền theo currency) */
  format?: (n: number) => string;
  /** Mô tả cho trình đọc màn hình */
  title?: string;
}) {
  const fmt = (n: number | null) => (n == null ? '' : format ? format(n) : money(n, currency));
  const [picked, setPicked] = useState<string | null>(null);
  const max = Math.max(0, ...days.map((d) => d.revenue ?? 0));
  const lastWithData = [...days].reverse().find((d) => d.revenue != null)?.date;
  const maxDay = max > 0 ? days.find((d) => d.revenue === max)?.date : undefined;
  const fallback = showByDefault === 'max' ? (maxDay ?? lastWithData) : lastWithData;
  const shown = picked && days.some((d) => d.date === picked) ? picked : fallback;
  const label = days
    .map((d) => `${dayLabel(d.date, today)}: ${d.revenue == null ? 'chưa có số' : fmt(d.revenue)}`)
    .join(', ');

  return (
    <View style={s.bars} accessible accessibilityRole="image" accessibilityLabel={`${title}. ${label}`}>
      {days.map((d) => {
        const missing = d.revenue == null;
        // Cột 0 vẫn thấy được (vạch 2 trên đường nền); cột > 0 tối thiểu 4 để không biến mất
        const h = missing || max <= 0 ? 0 : Math.max(4, Math.round((d.revenue! / max) * MAX_BAR));
        const isToday = d.date === today;
        return (
          <Pressable key={d.date} style={s.col} onPress={() => setPicked((p) => (p === d.date ? null : d.date))}>
            <View style={s.track}>
              {d.date === shown && (
                // Nhãn rộng hơn cột (cột hẹp khi có 7 cột) – canh giữa trên cột, tràn sang hai bên
                <View style={s.valueBox}>
                  <Text style={[s.value, d.date === picked && s.valuePicked]} numberOfLines={1}>
                    {missing ? 'Chưa có số' : fmt(d.revenue)}
                  </Text>
                </View>
              )}
              {missing ? (
                // iOS chỉ vẽ nét đứt khi 4 cạnh viền bằng nhau → vẽ đủ khung rồi cắt cạnh dưới
                <View style={s.missingClip}>
                  <View style={s.missing} />
                </View>
              ) : d.revenue === 0 ? (
                <View style={[s.bar, s.zero]} />
              ) : (
                <View style={[s.bar, { height: h }, d.date === picked && s.barPicked]} />
              )}
            </View>
            {/* 7 cột (màn chi tiết video): "Hôm nay" không vừa → thu nhỏ chữ thay vì cắt "Hôm n…" */}
            <Text style={[s.day, isToday && s.dayToday]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {dayLabel(d.date, today, short)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  bars: { flexDirection: 'row', gap: 2 },
  col: { flex: 1, minWidth: 0, gap: 6 },
  track: {
    height: MAX_BAR + 18,
    alignItems: 'center',
    justifyContent: 'flex-end',
    borderBottomWidth: 1,
    borderColor: C.line2,
  },
  bar: { width: '60%', maxWidth: 28, backgroundColor: C.accent, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barPicked: { backgroundColor: '#ff6b8f' },
  zero: { height: 2, backgroundColor: C.line2, borderRadius: 1 },
  missingClip: { width: '60%', maxWidth: 28, height: MAX_BAR, overflow: 'hidden' },
  missing: {
    height: MAX_BAR + 4,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: C.line2,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  valueBox: { width: 96, alignItems: 'center' },
  value: { marginBottom: 3, fontSize: 11, lineHeight: 14, color: C.text2, fontVariant: ['tabular-nums'] },
  valuePicked: { color: C.text, fontWeight: '600' },
  day: { textAlign: 'center', fontSize: 11, color: C.text3 },
  dayToday: { color: C.text2, fontWeight: '600' },
});
