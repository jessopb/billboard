import { useState, type DragEvent, type ReactNode } from 'react';
import { GripVertical } from 'lucide-react';
import type { ElementInfo } from './editor/index.ts';

interface Props {
  layers: ElementInfo[];
  selectedId?: string;
  icon(layer: ElementInfo): ReactNode;
  onSelect(id: string): void;
  onPlace(id: string, position: number): void;
}

/** The top layer comes first. Drag one to change what covers what. */
export function Layers({ layers, selectedId, icon, onSelect, onPlace }: Props) {
  const [dragged, setDragged] = useState<number | null>(null);
  /** The space the layer would drop into: 0 is above the first one. */
  const [gap, setGap] = useState<number | null>(null);
  const end = () => {
    setDragged(null);
    setGap(null);
  };
  const over = (event: DragEvent, index: number) => {
    if (dragged === null) return;
    event.preventDefault();
    const { top, height } = event.currentTarget.getBoundingClientRect();
    setGap(event.clientY > top + height / 2 ? index + 1 : index);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    if (dragged !== null && gap !== null) onPlace(layers[dragged]!.id, gap > dragged ? gap - 1 : gap);
    end();
  };
  return (
    <ol className="layers" onDrop={drop}>
      {layers.map((layer, index) => (
        <li
          key={layer.id}
          draggable
          className={[dragged === index && 'dragged', gap === index && 'above', gap === layers.length && index === layers.length - 1 && 'below'].filter(Boolean).join(' ')}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', '');
            setDragged(index);
          }}
          onDragOver={(event) => over(event, index)}
          onDragEnd={end}
        >
          <button className="quiet" title="Drag to reorder" aria-pressed={layer.id === selectedId} onClick={() => onSelect(layer.id)}>
            {icon(layer)}
            <span>{layer.label}</span>
            <GripVertical className="grip" />
          </button>
        </li>
      ))}
    </ol>
  );
}
