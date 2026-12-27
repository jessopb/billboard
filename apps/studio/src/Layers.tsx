import type { ReactNode } from 'react';
import { GripVertical } from 'lucide-react';
import type { ElementInfo } from './editor/index.ts';
import { useReorder } from './useReorder.ts';

interface Props {
  layers: ElementInfo[];
  selectedId?: string;
  icon(layer: ElementInfo): ReactNode;
  onSelect(id: string): void;
  onPlace(id: string, position: number): void;
}

/** The top layer comes first. Drag one to change what covers what. */
export function Layers({ layers, selectedId, icon, onSelect, onPlace }: Props) {
  const { list, item } = useReorder(layers.length, (from, to) => onPlace(layers[from]!.id, to));
  return (
    <ol className="layers" {...list}>
      {layers.map((layer, index) => (
        <li key={layer.id} {...item(index)}>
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
