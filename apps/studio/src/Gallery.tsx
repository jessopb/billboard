import { useEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { CanvasSize, Template } from '@billboard/schema';
import { deleteTemplate, loadTemplates } from './api.ts';
import { BUILT_IN_TEMPLATES } from './editor/index.ts';
import { Thumbnail } from './Thumbnail.tsx';

const EMPTY = { id: 'blank', html: '', css: '' };

interface Props {
  canvas: CanvasSize;
  /** Without a template, the new slide is empty. */
  onChoose(template?: Template): void;
  onClose(): void;
}

/** Where a new slide starts from. The slide is a copy, so templates can change or go without affecting it. */
export function Gallery({ canvas, onChoose, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [own, setOwn] = useState<Template[]>([]);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    dialog.current!.showModal();
    loadTemplates().then(setOwn, (error: Error) => setProblem(`Your templates could not be loaded: ${error.message}`));
  }, []);

  const remove = async (template: Template) => {
    if (!confirm(`Delete the template "${template.name}"? Slides made from it stay as they are.`)) return;
    try {
      await deleteTemplate(template.id);
      setOwn((all) => all.filter(({ id }) => id !== template.id));
    } catch (error) {
      setProblem(`Not deleted: ${(error as Error).message}`);
    }
  };
  const choice = (name: string, template?: Template) => (
    <button className="thumbnail" onClick={() => onChoose(template)}>
      <Thumbnail canvas={canvas} content={template?.content ?? EMPTY} background={template?.project.slides[0] ?? {}} />
      <span>{name}</span>
    </button>
  );

  return (
    // A click on the dialog itself is a click outside its content.
    <dialog ref={dialog} className="gallery" aria-label="Add a slide" onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div>
        <div className="heading">
          <h2>Add a slide</h2>
          <button className="quiet icon" aria-label="Close" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        <ul>
          <li>{choice('Blank')}</li>
          {BUILT_IN_TEMPLATES.map((template) => <li key={template.id}>{choice(template.name, template)}</li>)}
        </ul>
        <h3>Your templates</h3>
        {problem && <p role="alert">{problem}</p>}
        {!own.length && !problem && <p>None yet. Open a slide you like and choose Save as template in its settings.</p>}
        <ul>
          {own.map((template) => (
            <li key={template.id}>
              {choice(template.name, template)}
              <button className="icon remove" aria-label={`Delete template ${template.name}`} title="Delete this template" onClick={() => remove(template)}><Trash2 /></button>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
