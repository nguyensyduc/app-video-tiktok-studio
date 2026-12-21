import React, { useRef, useState } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';

export interface DragHandle {
  /** Gọi từ onLongPress của item: bắt đầu kéo item này */
  start: () => void;
  /** Gọi từ onPressOut của item: thả tay mà chưa kéo thì huỷ */
  release: () => void;
  dragging: boolean;
}

/** Item ở vị trí `k` dịch đi bao nhiêu khi item `from` đang được kéo tới vị trí `to` */
export function shiftFor(k: number, from: number, to: number, size: number) {
  if (from < to && k > from && k <= to) return -size;
  if (to < from && k >= to && k < from) return size;
  return 0;
}

/** Vị trí mới của item đang kéo: so tâm item (sau khi dịch dy) với tâm các item khác */
export function targetIndex(layouts: { y: number; h: number }[], from: number, dy: number) {
  const self = layouts[from];
  if (!self) return from;
  const center = self.y + self.h / 2 + dy;
  let to = from;
  layouts.forEach((l, k) => {
    if (k < from && center < l.y + l.h / 2) to = Math.min(to, k);
    if (k > from && center > l.y + l.h / 2) to = Math.max(to, k);
  });
  return to;
}

/**
 * Danh sách đổi thứ tự bằng cách nhấn giữ rồi kéo lên/xuống (chỉ dùng PanResponder + Animated, không cần thư viện
 * native). Item có chiều cao khác nhau. Trong lúc kéo, onDragChange(true) để màn cha khoá cuộn ScrollView.
 */
export function DraggableList<T>({
  items,
  keyOf,
  gap,
  renderItem,
  onMove,
  onDragChange,
}: {
  items: T[];
  keyOf: (item: T) => string;
  gap: number;
  renderItem: (item: T, drag: DragHandle) => React.ReactNode;
  onMove: (key: string, to: number) => void;
  onDragChange?: (active: boolean) => void;
}) {
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const layouts = useRef(new Map<string, { y: number; h: number }>());
  const anims = useRef(new Map<string, Animated.Value>());
  const drag = useRef<{ key: string; from: number; to: number; granted: boolean } | null>(null);
  const keys = useRef<string[]>([]);
  keys.current = items.map(keyOf);
  // Giữ callback mới nhất cho PanResponder (tạo một lần)
  const cb = useRef({ onMove, onDragChange });
  cb.current = { onMove, onDragChange };

  const anim = (key: string) => {
    let v = anims.current.get(key);
    if (!v) anims.current.set(key, (v = new Animated.Value(0)));
    return v;
  };

  const finish = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (commit && d.to !== d.from) cb.current.onMove(d.key, d.to);
    keys.current.forEach((k) => anim(k).setValue(0));
    setDraggingKey(null);
    cb.current.onDragChange?.(false);
  };

  const responder = useRef(
    PanResponder.create({
      // Chỉ nhận cử chỉ khi một item đã được nhấn giữ
      onMoveShouldSetPanResponderCapture: () => !!drag.current,
      onPanResponderGrant: () => {
        if (drag.current) drag.current.granted = true;
      },
      onPanResponderMove: (_, g) => {
        const d = drag.current;
        if (!d) return;
        anim(d.key).setValue(g.dy);
        const list = keys.current.map((k) => layouts.current.get(k) ?? { y: 0, h: 0 });
        const to = targetIndex(list, d.from, g.dy);
        if (to === d.to) return;
        d.to = to;
        const size = (list[d.from]?.h ?? 0) + gap;
        keys.current.forEach((k, i) => {
          if (i === d.from) return;
          Animated.timing(anim(k), { toValue: shiftFor(i, d.from, to, size), duration: 150, useNativeDriver: true }).start();
        });
      },
      onPanResponderRelease: () => finish(true),
      onPanResponderTerminate: () => finish(true),
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  return (
    <View style={{ gap }} {...responder.panHandlers}>
      {items.map((item, i) => {
        const key = keyOf(item);
        const dragging = draggingKey === key;
        const handle: DragHandle = {
          dragging,
          start: () => {
            if (drag.current) return;
            drag.current = { key, from: i, to: i, granted: false };
            setDraggingKey(key);
            cb.current.onDragChange?.(true);
          },
          release: () => {
            // Mất quyền chạm vì PanResponder đã nhận cử chỉ kéo cũng gọi onPressOut → đợi một nhịp rồi mới xét
            setTimeout(() => {
              if (drag.current?.key === key && !drag.current.granted) finish(false);
            }, 0);
          },
        };
        return (
          <Animated.View
            key={key}
            onLayout={(e) => layouts.current.set(key, { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height })}
            style={[{ transform: [{ translateY: anim(key) }, { scale: dragging ? 1.02 : 1 }] }, dragging && s.dragging]}>
            {renderItem(item, handle)}
          </Animated.View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  dragging: {
    zIndex: 10,
    opacity: 0.95,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
});
