import { useCallback, useEffect, useRef, useState } from 'react';
import { projectSchema, type Project } from '@billboard/schema';
import { buildSlideDocument } from '@billboard/renderer';
import { createSlideEditor, type EditorState, type SlideEditor } from './editor/index.ts';
import { Inspector } from './Inspector.tsx';
import { Preview } from './Preview.tsx';

export function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [state, setState] = useState<EditorState>({ layers: [], selected: null });
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<SlideEditor | null>(null);

  useEffect(() => {
    fetch('/api/project')
      .then(async (response) => {
        if (!response.ok) throw new Error(`the local API answered ${response.status}`);
        setProject(projectSchema.parse(await response.json()));
      })
      .catch((error: Error) => setStatus(`Could not open the project: ${error.message}`));
  }, []);

  useEffect(() => {
    if (!project || !container.current) return;
    const instance = createSlideEditor({
      container: container.current,
      canvas: project.canvas,
      document: project.editorDocument,
      onState: setState,
      onEdit: () => setStatus('Unsaved changes'),
    });
    editor.current = instance;
    return () => {
      editor.current = null;
      instance.destroy();
    };
  }, [project]);

  const save = useCallback(async () => {
    if (!project || !editor.current) return;
    setStatus('Saving…');
    try {
      const response = await fetch('/api/project', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...project, editorDocument: editor.current.getDocument() }),
      });
      if (!response.ok) throw new Error(`the local API answered ${response.status}`);
      setStatus('Saved');
    } catch (error) {
      setStatus(`Not saved: ${(error as Error).message}`);
    }
  }, [project]);

  const openPreview = () => {
    const slide = editor.current?.exportSlides()[0];
    if (slide && project) setPreview(buildSlideDocument(slide, project.canvas));
  };

  return (
    <div className="studio">
      <header>
        <strong>{project?.title ?? 'Billboard'}</strong>
        <div className="group">
          <button onClick={() => editor.current?.add('text')}>Add text</button>
          <button onClick={() => editor.current?.add('image', { src: 'assets/sample.png' })}>Add image</button>
          <button onClick={() => editor.current?.add('shape')}>Add shape</button>
        </div>
        <div className="group">
          <button onClick={() => editor.current?.undo()}>Undo</button>
          <button onClick={() => editor.current?.redo()}>Redo</button>
        </div>
        <span className="status" role="status">{status}</span>
        <button onClick={openPreview}>Preview</button>
        <button className="primary" onClick={save}>Save</button>
      </header>
      <main ref={container} />
      <Inspector state={state} editor={editor} />
      {preview && project && <Preview html={preview} canvas={project.canvas} onClose={() => setPreview(null)} />}
    </div>
  );
}
