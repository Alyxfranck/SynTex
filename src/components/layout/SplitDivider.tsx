import { useRef, type RefObject } from "react";

type Props = {
  container: RefObject<HTMLDivElement | null>;
  position: number;
  onChange: (position: number) => void;
};

const MIN_POSITION = 20;
const MAX_POSITION = 80;

export function SplitDivider({ container, position, onChange }: Props) {
  const dragging = useRef(false);
  const updatePosition = (clientX: number) => {
    const bounds = container.current?.getBoundingClientRect();
    if (!bounds || bounds.width === 0) return;
    onChange(Math.min(MAX_POSITION, Math.max(MIN_POSITION, (clientX - bounds.left) / bounds.width * 100)));
  };

  return (
    <div
      className="split-divider"
      style={{ left: `${position}%` }}
      role="separator"
      aria-label="Resize document panes"
      aria-orientation="vertical"
      aria-valuemin={MIN_POSITION}
      aria-valuemax={MAX_POSITION}
      aria-valuenow={Math.round(position)}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        updatePosition(event.clientX);
      }}
      onPointerMove={(event) => { if (dragging.current) updatePosition(event.clientX); }}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; }}
      onLostPointerCapture={() => { dragging.current = false; }}
      onKeyDown={(event) => {
        let next = position;
        if (event.key === "ArrowLeft") next -= 2;
        else if (event.key === "ArrowRight") next += 2;
        else if (event.key === "Home") next = MIN_POSITION;
        else if (event.key === "End") next = MAX_POSITION;
        else return;
        event.preventDefault();
        onChange(Math.min(MAX_POSITION, Math.max(MIN_POSITION, next)));
      }}
    />
  );
}
