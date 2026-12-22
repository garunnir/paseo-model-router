import { type ReactNode, useMemo, useRef } from "react";
import { PanResponder } from "react-native";

export interface DragState {
  profileId: string;
  from: number;
  dy: number;
}

/** Index the dragged row lands on: it passes a neighbour once it crosses that neighbour's midpoint. */
export function dropIndex(heights: readonly number[], from: number, dy: number): number {
  let target = from;
  let travelled = 0;
  if (dy > 0) {
    for (let i = from + 1; i < heights.length; i += 1) {
      if (dy < travelled + heights[i] / 2) break;
      travelled += heights[i];
      target = i;
    }
  } else {
    for (let i = from - 1; i >= 0; i -= 1) {
      if (-dy < travelled + heights[i] / 2) break;
      travelled += heights[i];
      target = i;
    }
  }
  return target;
}

/** Vertical offset of a non-dragged row while another row is dragged from `from` towards `target`. */
export function shiftFor(index: number, from: number, target: number, draggedHeight: number): number {
  if (from < target && index > from && index <= target) return -draggedHeight;
  if (target < from && index >= target && index < from) return draggedHeight;
  return 0;
}

export interface DraggableRowProps {
  profileId: string;
  disabled: boolean;
  onDragStart: (profileId: string) => void;
  onDragMove: (dy: number) => void;
  onDragEnd: (commit: boolean) => void;
  renderHandle: (handlers: object) => ReactNode;
}

/** Owns one row's PanResponder; the parent owns the drag state and the order. */
export function DraggableRow({
  profileId,
  disabled,
  onDragStart,
  onDragMove,
  onDragEnd,
  renderHandle,
}: DraggableRowProps) {
  const latest = useRef({ profileId, disabled, onDragStart, onDragMove, onDragEnd });
  latest.current = { profileId, disabled, onDragStart, onDragMove, onDragEnd };
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !latest.current.disabled,
        onMoveShouldSetPanResponder: () => !latest.current.disabled,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => latest.current.onDragStart(latest.current.profileId),
        onPanResponderMove: (_e, g) => latest.current.onDragMove(g.dy),
        onPanResponderRelease: () => latest.current.onDragEnd(true),
        onPanResponderTerminate: () => latest.current.onDragEnd(false),
      }),
    [],
  );
  return <>{renderHandle(responder.panHandlers)}</>;
}
