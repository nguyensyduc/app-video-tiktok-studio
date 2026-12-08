import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { monthKey } from '../../core';
import { useTiktok } from '../store';
import { C } from './theme';

const shiftMonth = (m: string, d: number) => {
  const [y, mo] = m.split('-').map(Number);
  return monthKey(new Date(y, mo - 1 + d, 1));
};

/** ‹ 12/2026 › – tháng dùng chung cho danh sách và màn chi tiết (store.month), không quá tháng hiện tại */
export function MonthPicker({ now }: { now: number }) {
  const month = useTiktok((s) => s.month);
  const setMonth = useTiktok((s) => s.setMonth);
  const atLatest = month >= monthKey(now);
  return (
    <View style={s.box}>
      <Pressable style={s.btn} onPress={() => setMonth(shiftMonth(month, -1))} accessibilityLabel="Tháng trước" hitSlop={6}>
        <Text style={s.chev}>‹</Text>
      </Pressable>
      <Text style={s.text}>
        {month.slice(5)}/{month.slice(0, 4)}
      </Text>
      <Pressable
        style={[s.btn, atLatest && s.off]}
        disabled={atLatest}
        onPress={() => setMonth(shiftMonth(month, 1))}
        accessibilityLabel="Tháng sau"
        hitSlop={6}>
        <Text style={s.chev}>›</Text>
      </Pressable>
    </View>
  );
}

export const monthLabelOf = (month: string, now: number) =>
  month === monthKey(now) ? 'Tháng này' : `Tháng ${month.slice(5)}/${month.slice(0, 4)}`;

const s = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 32,
    backgroundColor: C.bg3,
    borderWidth: 1,
    borderColor: C.line2,
    borderRadius: 7,
    alignSelf: 'flex-start',
  },
  btn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  chev: { color: C.text, fontSize: 18, lineHeight: 20 },
  text: { color: C.text, fontSize: 13, fontWeight: '600', minWidth: 62, textAlign: 'center', fontVariant: ['tabular-nums'] },
  off: { opacity: 0.3 },
});
