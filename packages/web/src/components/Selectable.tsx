import type { ReactNode } from 'react';

/**
 * A card with a checkbox. While anything is selected (`selecting`), clicking
 * the card toggles it instead of opening it.
 */
export function Selectable({
  label,
  selected,
  selecting,
  onClick,
  children,
}: {
  label: string;
  selected: boolean;
  selecting: boolean;
  onClick: (shift: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className={`selectable${selected ? ' selected' : ''}${selecting ? ' selecting' : ''}`}>
      <input
        type="checkbox"
        className="select-box"
        aria-label={`Select ${label}`}
        checked={selected}
        onChange={(e) => onClick((e.nativeEvent as MouseEvent).shiftKey === true)}
      />
      <div
        onClickCapture={(e) => {
          if (!selecting) return;
          e.preventDefault();
          e.stopPropagation();
          onClick(e.shiftKey);
        }}
      >
        {children}
      </div>
    </div>
  );
}
