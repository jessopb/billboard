import { FONT_FAMILIES } from '@billboard/fonts';
import type { Brand } from '@billboard/schema';
import { READY_MADE_BRANDS } from './editor/index.ts';

interface Props {
  brand?: Brand;
  /** Nothing goes back to the templates' own colours. */
  onBrand(brand?: Brand): void;
}

const same = (a: Brand | undefined, b: Brand) => a?.main === b.main && a.accent === b.accent && a.font === b.font;

/** The colours and font that built-in templates come in. The templates around it show the result. */
export function BrandPanel({ brand, onBrand }: Props) {
  const { name: _, ...first } = READY_MADE_BRANDS[0]!;
  const now = brand ?? first;
  const colour = (label: string, key: 'main' | 'accent') => (
    <label className="colour">{label}<input type="color" value={now[key]} onChange={(event) => onBrand({ ...now, [key]: event.target.value })} /><code>{now[key]}</code></label>
  );
  return (
    <section className="brand" aria-label="Brand colours">
      <p>Templates below follow these colours. Slides you already have stay as they are.</p>
      <div className="group" role="group" aria-label="Ready-made">
        <button aria-pressed={!brand} onClick={() => onBrand(undefined)}>Original</button>
        {READY_MADE_BRANDS.map(({ name, ...choice }) => (
          <button key={name} aria-pressed={same(brand, choice)} onClick={() => onBrand(choice)}>
            <span className="swatch" style={{ background: `linear-gradient(90deg, ${choice.main} 60%, ${choice.accent} 60%)` }} />{name}
          </button>
        ))}
      </div>
      <div className="own">
        {colour('Main colour', 'main')}
        {colour('Accent colour', 'accent')}
        <label>
          Heading font
          <select value={now.font} onChange={(event) => onBrand({ ...now, font: event.target.value })}>
            {FONT_FAMILIES.map((family) => <option key={family}>{family}</option>)}
          </select>
        </label>
      </div>
    </section>
  );
}
