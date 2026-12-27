import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project, Slide } from '@billboard/schema';
import { buildSlideDocument } from '@billboard/renderer';
import { exportBundle, importBundle, loadProject, publish, saveProject, uploadImage } from './api.ts';
import { createSlideEditor, type EditorState, type SlideEditor } from './editor/index.ts';
import { Inspector } from './Inspector.tsx';
import { Preview } from './Preview.tsx';
import { Slides } from './Slides.tsx';
import { useTask } from './useTask.ts';

export function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [openId, setOpenId] = useState('');
  const [state, setState] = useState<EditorState>({ layers: [], selected: null });
  const { status, setStatus, busy, edited, run } = useTask();
  const [preview, setPreview] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const bundlePicker = useRef<HTMLInputElement>(null);
  const editor = useRef<SlideEditor | null>(null);

  const show = useCallback((loaded: Project) => {
    setSlides(loaded.slides);
    setOpenId(loaded.slides[0]!.id);
    setProject(loaded);
  }, []);

  useEffect(() => {
    loadProject().then(
      show,
      (error: Error) => setStatus(`Could not open the project: ${error.message}`),
    );
  }, [show, setStatus]);

  useEffect(() => {
    if (!project || !container.current) return;
    let instance: SlideEditor;
    try {
      instance = createSlideEditor({
        container: container.current,
        canvas: project.canvas,
        document: project.editorDocument,
        onState: setState,
        onEdit: edited,
      });
    } catch (error) {
      // Leaves Import available, so a draft that can't be opened can still be replaced.
      setStatus(`Could not open the project: ${(error as Error).message}`);
      setProject(null);
      return;
    }
    editor.current = instance;
    return () => {
      editor.current = null;
      instance.destroy();
    };
  }, [project, edited, setStatus]);

  const currentProject = (): Project => ({ ...project!, slides, editorDocument: editor.current!.getDocument() });
  const save = async () => {
    await editor.current?.finishEditing();
    await run({ doing: 'Saving…', done: 'Saved', failed: 'Not saved' }, () => saveProject(currentProject()));
  };
  const saveAndPublish = async () => {
    await editor.current?.finishEditing();
    await run({ doing: 'Publishing…', done: 'Published', failed: 'Not published' }, async () => {
      // Take both before waiting, so the saved draft and the published slides always match.
      const saved = currentProject();
      const contents = editor.current!.exportSlides();
      await saveProject(saved);
      await publish(saved, contents);
    });
  };
  const addImage = (file: File) =>
    run({ doing: 'Uploading…', failed: 'Image not added' }, async () => {
      const image = await uploadImage(file);
      editor.current?.addImage(image);
    });

  const exportPublished = () => run({ doing: 'Exporting…', done: 'Exported the published version', failed: 'Not exported' }, exportBundle);
  const importFile = (file: File) => {
    if (!confirm(`Replace the slides in Studio with "${file.name}"?\n\nThe current ones are backed up. The player keeps showing what it has until you publish.`)) return;
    void run({ doing: 'Importing…', done: 'Imported. Publish to show it on the player', failed: 'Not imported' }, async () => {
      // Save first, so the backup includes the latest edits.
      await editor.current?.finishEditing();
      if (project) await saveProject(currentProject());
      show(await importBundle(file));
    });
  };

  const openPreview = async () => {
    await editor.current?.finishEditing();
    const slide = editor.current?.exportSlides().find(({ id }) => id === openId);
    if (slide && project) setPreview(buildSlideDocument(slide, project.canvas));
  };

  const openSlide = (id: string) => {
    editor.current?.openSlide(id);
    setOpenId(id);
  };
  const addSlide = () => {
    const id = editor.current!.addSlide();
    setSlides([...slides, { id, name: `Slide ${slides.length + 1}`, durationMs: 8000 }]);
    setOpenId(id);
  };
  const removeSlide = (id: string) => {
    if (!confirm('Delete this slide? This cannot be undone.')) return;
    const index = slides.findIndex((slide) => slide.id === id);
    const rest = slides.filter((slide) => slide.id !== id);
    openSlide(rest[Math.min(index, rest.length - 1)]!.id);
    editor.current!.removeSlide(id);
    setSlides(rest);
  };

  return (
    <div className="studio">
      <header>
        <strong>{project?.title ?? 'Billboard'}</strong>
        <div className="group">
          <button onClick={() => editor.current?.addText()}>Add text</button>
          <button disabled={busy} onClick={() => picker.current?.click()}>Add image</button>
          <button onClick={() => editor.current?.addShape()}>Add shape</button>
          <input
            ref={picker}
            type="file"
            hidden
            aria-label="Image file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void addImage(file);
            }}
          />
        </div>
        <div className="group">
          <button onClick={() => editor.current?.undo()}>Undo</button>
          <button onClick={() => editor.current?.redo()}>Redo</button>
        </div>
        <span className="status" role="status">{status}</span>
        <a href="/player/" target="_blank" rel="noreferrer">Open player</a>
        <button onClick={openPreview}>Preview</button>
        <button disabled={busy || !project} onClick={save}>Save</button>
        <button disabled={busy || !project} className="primary" onClick={saveAndPublish}>Publish</button>
      </header>
      <Slides
        disabled={!project}
        slides={slides}
        openId={openId}
        onOpen={openSlide}
        onAdd={addSlide}
        onRemove={removeSlide}
        onChange={(changed) => {
          setSlides(changed);
          edited();
        }}
      >
        <section aria-label="File">
          <button disabled={busy} onClick={() => bundlePicker.current?.click()}>Import…</button>
          <button disabled={busy || !project} onClick={exportPublished}>Export published</button>
          <input
            ref={bundlePicker}
            type="file"
            hidden
            aria-label="Presentation file"
            accept=".zip,application/zip"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) importFile(file);
            }}
          />
        </section>
      </Slides>
      <main ref={container} />
      <Inspector state={state} editor={editor} />
      {preview && project && <Preview html={preview} canvas={project.canvas} onClose={() => setPreview(null)} />}
    </div>
  );
}
