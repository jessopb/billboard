import { useState, type DragEvent } from 'react';

/** Lets list items be dragged into a new order. `place` gets the old and new positions. */
export function useReorder(count: number, place: (from: number, to: number) => void) {
  const [dragged, setDragged] = useState<number | null>(null);
  /** The space the item would drop into: 0 is before the first one. */
  const [gap, setGap] = useState<number | null>(null);
  const end = () => {
    setDragged(null);
    setGap(null);
  };

  const list = {
    onDrop(event: DragEvent) {
      event.preventDefault();
      if (dragged !== null && gap !== null) {
        const to = gap > dragged ? gap - 1 : gap;
        if (to !== dragged) place(dragged, to);
      }
      end();
    },
  };
  const item = (index: number) => ({
    draggable: true,
    className: [dragged === index && 'dragged', gap === index && 'before', gap === count && index === count - 1 && 'after'].filter(Boolean).join(' '),
    onDragStart(event: DragEvent) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', '');
      setDragged(index);
    },
    onDragOver(event: DragEvent) {
      if (dragged === null) return;
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      // In narrow windows the slides run from left to right.
      const sideways = getComputedStyle(event.currentTarget.parentElement!).display === 'flex';
      const past = sideways ? event.clientX > box.left + box.width / 2 : event.clientY > box.top + box.height / 2;
      setGap(past ? index + 1 : index);
    },
    onDragEnd: end,
  });
  return { list, item };
}
