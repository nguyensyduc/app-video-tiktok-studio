import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

/** Biến màu của bản desktop (renderer/src/App.css :root) */
export const C = {
  bg: '#0f1012',
  bg2: '#16171a',
  bg3: '#1d1f23',
  bg4: '#262930',
  line: '#2a2d34',
  line2: '#363a43',
  text: '#e9eaee',
  text2: '#a4a8b3',
  text3: '#6d727e',
  accent: '#ff3b6b',
  accentSoft: 'rgba(255, 59, 107, 0.14)',
  ok: '#34d399',
  warn: '#fbbf24',
  err: '#f87171',
};
export const RADIUS = 10;
export const RADIUS_SM = 7;

export type Tone = '' | 'ok' | 'warn' | 'err';
const TONE: Record<Tone, { bg: string; fg: string }> = {
  '': { bg: C.bg4, fg: C.text2 },
  ok: { bg: 'rgba(52, 211, 153, 0.14)', fg: C.ok },
  warn: { bg: 'rgba(251, 191, 36, 0.14)', fg: C.warn },
  err: { bg: 'rgba(248, 113, 113, 0.14)', fg: C.err },
};
export const toneColor = (t: Tone) => TONE[t].fg;

export function Pill({ text, tone = '', onPress, small }: { text: string; tone?: Tone; onPress?: () => void; small?: boolean }) {
  const t = TONE[tone];
  const body = (
    <View style={[ui.pill, small && ui.pillSmall, { backgroundColor: t.bg }]}>
      <Text style={[ui.pillText, small && ui.pillTextSmall, { color: t.fg }]} numberOfLines={small ? 1 : 2}>
        {text}
      </Text>
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button">
      {body}
    </Pressable>
  ) : (
    body
  );
}

type BtnKind = 'default' | 'primary' | 'danger' | 'ghost';

export function Btn({
  label,
  onPress,
  kind = 'default',
  small,
  disabled,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  kind?: BtnKind;
  small?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        ui.btn,
        small && ui.btnSmall,
        kind === 'primary' && ui.btnPrimary,
        kind === 'danger' && ui.btnDanger,
        kind === 'ghost' && ui.btnGhost,
        pressed && !disabled && ui.btnPressed,
        disabled && ui.btnDisabled,
        style,
      ]}>
      <Text
        style={[ui.btnText, small && ui.btnTextSmall, kind === 'primary' && ui.btnTextPrimary, kind === 'danger' && ui.btnTextDanger]}
        numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export const ui = StyleSheet.create({
  label: { color: C.text3, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4 },
  sub: { color: C.text3, fontSize: 11.5 },
  muted: { color: C.text2, fontSize: 12 },
  hint: { color: C.text3, fontSize: 12, lineHeight: 17 },
  bad: { color: C.err },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  pillText: { fontSize: 11.5 },
  pillSmall: { paddingHorizontal: 7, paddingVertical: 2, flexShrink: 1 },
  pillTextSmall: { fontSize: 11 },
  btn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS_SM,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.bg3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSmall: { minHeight: 32, paddingHorizontal: 10 },
  btnPrimary: { backgroundColor: C.accent, borderColor: C.accent },
  btnDanger: { backgroundColor: 'transparent', borderColor: C.line2 },
  btnGhost: { backgroundColor: 'transparent', borderColor: 'transparent' },
  btnPressed: { backgroundColor: C.bg4 },
  btnDisabled: { opacity: 0.45 },
  btnText: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  btnTextSmall: { fontSize: 12.5 },
  btnTextPrimary: { color: '#fff' },
  btnTextDanger: { color: C.err },
});
