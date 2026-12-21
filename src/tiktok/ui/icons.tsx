import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { C } from './theme';

/**
 * Icon đặc 24×24 cho số liệu video (lượt xem / tim / bình luận), đặt trong vòng tròn nền (StatBubble ở VideoList).
 * Hình dáng theo bộ Lucide (https://lucide.dev, giấy phép ISC), tô đặc.
 * `hole`: màu các chi tiết khoét bên trong (con ngươi, ba chấm) – trùng màu vòng tròn nền.
 */
type IconProps = { size?: number; color?: string; hole?: string };

/** Lượt xem: mắt đặc, con ngươi khoét */
export const EyeIcon = ({ size = 15, color = C.text, hole = C.bg4 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      fill={color}
      d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"
    />
    <Circle cx={12} cy={12} r={3.6} fill={hole} />
    <Circle cx={12} cy={12} r={1.6} fill={color} />
  </Svg>
);

/** Lượt tim: tim đặc */
export const HeartIcon = ({ size = 15, color = C.text }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      fill={color}
      stroke={color}
      strokeWidth={1.5}
      strokeLinejoin="round"
      d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
    />
  </Svg>
);

/** Bình luận: bong bóng chat đặc có ba chấm */
export const CommentIcon = ({ size = 15, color = C.text, hole = C.bg4 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path fill={color} stroke={color} strokeWidth={1.5} strokeLinejoin="round" d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    <Circle cx={8} cy={12} r={1.35} fill={hole} />
    <Circle cx={12} cy={12} r={1.35} fill={hole} />
    <Circle cx={16} cy={12} r={1.35} fill={hole} />
  </Svg>
);
