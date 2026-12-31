import { SHAPES } from './editor/index.ts';

interface Props {
  /** Starts what each button is called, such as "Add". */
  verb: string;
  /** The shape in use now, if this changes one. */
  current?: string;
  /** A line is only a thin rectangle, so there is nothing to change to. */
  exclude?: string;
  onChoose(id: string): void;
}

/** A small picture of every shape. */
export function ShapeButtons({ verb, current, exclude, onChoose }: Props) {
  return SHAPES.filter(({ id }) => id !== exclude).map(({ id, name, width, height, style }) => {
    const scale = 26 / Math.max(width, height);
    return (
      <button key={id} className="quiet" aria-label={`${verb} ${name.toLowerCase()}`} title={name} aria-pressed={current === undefined ? undefined : current === id} onClick={() => onChoose(id)}>
        <span style={{ width: width * scale, height: Math.max(3, height * scale), clipPath: style['clip-path'], borderRadius: style['border-radius'] === '48px' ? 4 : style['border-radius'] }} />
      </button>
    );
  });
}
