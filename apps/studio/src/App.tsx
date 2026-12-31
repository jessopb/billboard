import { useCallback, useEffect, useRef, useState } from 'react';
import type { Brand, Device, Project, Slide, SlideContent, Template } from '@billboard/schema';
import { buildSlideDocument } from '@billboard/renderer';
import { exportBundle, filesBase, importBundle, loadDraft, loadProject, loadScreens, publish, saveProject, saveTemplate, signOut, uploadImage, uploadVideo } from './api.ts';
import { createSlideEditor, type EditorDocument, type EditorState, type SlideEditor } from './editor/index.ts';
import { Gallery } from './Gallery.tsx';
import { Inspector } from './Inspector.tsx';
import { goHome } from './leaving.ts';
import { Preview, type PreviewSlide } from './Preview.tsx';
import { reachOf } from './screenStatus.ts';
import { Screens } from './Screens.tsx';
import { Slides } from './Slides.tsx';
import { Storage } from './Storage.tsx';
import { TopBar } from './TopBar.tsx';
import { Versions } from './Versions.tsx';
import { useTask, type Status } from './useTask.ts';

const DEFAULT_CANVAS = { width: 1920, height: 1080 };
const CHECK_SCREENS_MS = 10_000;

/** `username` is set on the central service, where Studio also manages screens. */
export function App({ username, onPassword = () => {} }: { username?: string; onPassword?(): void }) {
  const [project, setProject] = useState<Project | null>(null);
  /** Apart from `project`, as changing that starts the editor again. */
  const [title, setTitle] = useState('');
  const [brand, setBrand] = useState<Brand>();
  const [slides, setSlides] = useState<Slide[]>([]);
  const [openId, setOpenId] = useState('');
  const [state, setState] = useState<EditorState>({ layers: [], selected: null });
  const { message, unsaved, fail, busy, edited, run } = useTask();
  /** Whether the saved draft is what is published. Null when that couldn't be checked. */
  const [published, setPublished] = useState<boolean | null>();
  const [devices, setDevices] = useState<Device[] | null>(null);
  /** Goes up to look at the screens again right away. */
  const [round, setRound] = useState(0);
  const [preview, setPreview] = useState<{ slides: PreviewSlide[]; start: number } | null>(null);
  /** Slides deleted since the presentation was opened, the last one at the end. */
  const [deleted, setDeleted] = useState<{ slide: Slide; index: number; document: EditorDocument }[]>([]);
  const [contents, setContents] = useState<ReadonlyMap<string, SlideContent>>(new Map());
  const [screens, setScreens] = useState(false);
  const [history, setHistory] = useState(false);
  const [storage, setStorage] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const openIndex = slides.findIndex((slide) => slide.id === openId);
  const openedSlide = slides[openIndex];
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<SlideEditor | null>(null);

  const show = useCallback((loaded: Project) => {
    setTitle(loaded.title);
    setBrand(loaded.brand);
    setDeleted([]);
    setSlides(loaded.slides);
    setOpenId(loaded.slides[0]!.id);
    setProject(loaded);
  }, []);

  const checkDraft = useCallback(async () => setPublished(await loadDraft().then((draft) => draft.published, () => null)), []);
  useEffect(() => void checkDraft(), [checkDraft]);

  const following = Boolean(username && published && !unsaved);
  useEffect(() => {
    if (!following) return;
    let stopped = false;
    const look = () => document.visibilityState === 'visible' && loadScreens().then(({ screens: found }) => stopped || setDevices(found), () => stopped || setDevices(null));
    void look();
    const timer = setInterval(look, CHECK_SCREENS_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [following, round]);

  useEffect(() => {
    loadProject().then(
      show,
      (error) => fail('Could not open the project', error),
    );
  }, [show, fail]);

  useEffect(() => {
    if (!project || !container.current) return;
    let instance: SlideEditor;
    let drawing = 0;
    const drawThumbnails = () => {
      clearTimeout(drawing);
      drawing = window.setTimeout(() => setContents(new Map(instance.exportSlides().map((slide) => [slide.id, slide]))), 250);
    };
    try {
      instance = createSlideEditor({
        container: container.current,
        canvas: project.canvas,
        document: project.editorDocument,
        onState: (next) => {
          setState(next);
          drawThumbnails();
        },
        onEdit: () => {
          edited();
          drawThumbnails();
        },
        onNothingToUndo: () => restore.current(),
        onKey: (event) => keys.current(event),
      });
    } catch (error) {
      // Leaves Import available, so a draft that can't be opened can still be replaced.
      fail('Could not open the project', error);
      setProject(null);
      return;
    }
    editor.current = instance;
    return () => {
      clearTimeout(drawing);
      editor.current = null;
      instance.destroy();
    };
  }, [project, edited, fail]);

  useEffect(() => editor.current?.showBackground(openedSlide ?? {}), [project, openedSlide]);

  const currentProject = (): Project => ({ ...project!, title, brand, slides, editorDocument: editor.current!.getDocument() });
  const save = async () => {
    await editor.current?.finishEditing();
    await run({ doing: 'Saving…', done: 'Saved', brief: true, failed: 'Not saved' }, async (saved) => {
      await saveProject(currentProject());
      saved();
      await checkDraft();
    });
  };
  // Also reached from inside the canvas, which is a page of its own.
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    if (event.key.toLowerCase() !== 's' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    // Never the browser's own, which would save the web page.
    event.preventDefault();
    if (project && !busy && !event.repeat && !document.querySelector('dialog[open]')) void save();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  const saveAndPublish = async () => {
    await editor.current?.finishEditing();
    await run({ doing: 'Publishing…', done: 'Published', brief: true, failed: 'Not published' }, async (saved) => {
      // Take both before waiting, so the saved draft and the published slides always match.
      const draft = currentProject();
      const contents = editor.current!.exportSlides();
      await saveProject(draft);
      saved();
      // Until it is published, and if that fails.
      setPublished(false);
      await publish(draft, contents);
      setDevices(null);
      setRound((n) => n + 1);
      await checkDraft();
    });
  };
  const addImage = (file: File) =>
    run({ doing: 'Uploading…', failed: 'Image not added' }, async () => {
      const image = await uploadImage(file);
      editor.current?.addImage(image);
    });

  // A slide has a background picture or a video, so adding one replaces the other.
  const addBackgroundImage = (file: File) =>
    run({ doing: 'Uploading…', failed: 'Picture not added' }, async () => {
      const { src } = await uploadImage(file);
      changeSlide({ backgroundImage: src, backgroundVideo: undefined });
    });
  const addVideo = (file: File) =>
    run({ doing: 'Uploading video…', failed: 'Video not added' }, async () => {
      const backgroundVideo = await uploadVideo(file);
      changeSlide({ backgroundVideo, backgroundImage: undefined });
      // Shows the slide's settings, where the video can be replaced or removed.
      editor.current?.select(null);
    });

  const rename = () => {
    const name = prompt('Name this presentation', title)?.trim().slice(0, 80);
    if (!name || name === title) return;
    setTitle(name);
    edited();
  };
  const leave = async () => {
    if (unsaved && !confirm('Sign out without saving your changes?')) return;
    await run({ doing: 'Signing out…', failed: 'Not signed out' }, async () => {
      await signOut();
      goHome();
    });
  };

  const exportPublished = () => run({ doing: 'Exporting…', done: 'Exported the published version', failed: 'Not exported' }, exportBundle);
  const importFile = (file: File) => {
    if (!confirm(`Replace the slides in Studio with "${file.name}"?\n\nThe current ones are backed up. The player keeps showing what it has until you publish.`)) return;
    void run({ doing: 'Importing…', done: 'Imported. Publish to show it on the player', failed: 'Not imported' }, async (saved) => {
      // Save first, so the backup includes the latest edits.
      await editor.current?.finishEditing();
      if (project) await saveProject(currentProject());
      show(await importBundle(file));
      saved();
      await checkDraft();
    });
  };

  const openPreview = async () => {
    await editor.current?.finishEditing();
    const exported = new Map(editor.current?.exportSlides().map((slide) => [slide.id, slide]));
    if (!project || !exported.size) return;
    setPreview({
      start: Math.max(openIndex, 0),
      slides: slides.map((slide) => ({ html: buildSlideDocument(exported.get(slide.id)!, project.canvas, slide, filesBase), durationMs: slide.durationMs, videoUrl: slide.backgroundVideo })),
    });
  };

  const openSlide = (id: string) => {
    editor.current?.openSlide(id);
    editor.current?.select(null);
    setOpenId(id);
  };
  const changeSlide = (changes: Partial<Slide>) => {
    setSlides((all) => all.map((slide) => (slide.id === openId ? { ...slide, ...changes } : slide)));
    edited();
  };
  const addSlide = (template?: Template) => {
    setChoosing(false);
    const id = editor.current!.addSlide(template?.project.editorDocument);
    setSlides((all) => [...all, { durationMs: 8000, ...template?.project.slides[0], id, name: template?.name ?? `Slide ${all.length + 1}` }]);
    setOpenId(id);
  };
  const keepAsTemplate = async () => {
    const name = prompt('Name this template', openedSlide!.name)?.trim();
    if (!name) return;
    await editor.current?.finishEditing();
    await run({ doing: 'Saving the template…', failed: 'Template not saved' }, async () => {
      const content = editor.current!.exportSlides().find(({ id }) => id === openId)!;
      await saveTemplate({ name, content, project: { ...project!, title: name, brand: undefined, slides: [openedSlide!], editorDocument: editor.current!.getSlide(openId) } });
      setChoosing(true);
    });
  };
  const replaceImage = (file: File) =>
    run({ doing: 'Uploading…', failed: 'Picture not replaced' }, async () => {
      const { src } = await uploadImage(file);
      editor.current?.replaceImage(src);
    });
  const duplicateSlide = async () => {
    await editor.current?.finishEditing();
    const id = editor.current!.addSlide(editor.current!.getSlide(openId));
    setSlides((all) => all.flatMap((slide) => (slide.id === openId ? [slide, { ...slide, id, name: `${slide.name} copy` }] : [slide])));
    setOpenId(id);
  };
  const removeSlide = async (id: string) => {
    await editor.current?.finishEditing();
    const index = slides.findIndex((slide) => slide.id === id);
    const rest = slides.filter((slide) => slide.id !== id);
    const document = editor.current!.getSlide(id);
    openSlide(rest[Math.min(index, rest.length - 1)]!.id);
    editor.current!.removeSlide(id);
    setSlides(rest);
    setDeleted((all) => [...all, { slide: slides[index]!, index, document }]);
  };
  // Also reached with Ctrl+Z, once the open slide has nothing to undo.
  const restore = useRef(() => {});
  restore.current = () => {
    const last = deleted.at(-1);
    if (!last) return;
    const id = editor.current!.addSlide(last.document);
    setSlides((all) => all.toSpliced(last.index, 0, { ...last.slide, id }));
    setOpenId(id);
    setDeleted(deleted.slice(0, -1));
  };

  const standing = (): Status => {
    if (unsaved) return { text: 'Unsaved changes', tone: 'unsaved' };
    if (!project || published === undefined) return { text: '', tone: '' };
    if (published === null) return { text: 'Saved', tone: 'done' };
    if (!published) return { text: 'Saved, not published', tone: 'draft' };
    return username && devices ? reachOf(devices) : { text: 'Published', tone: 'done' };
  };
  const status = message ?? standing();

  return (
    <div className="studio">
      <TopBar
        title={project ? title : 'Billboard'}
        ready={Boolean(project)}
        {...{ busy, status, editor }}
        onRename={rename}
        onImage={addImage}
        onImport={importFile}
        onExport={exportPublished}
        username={username}
        onScreens={() => setScreens(true)}
        onStorage={() => setStorage(true)}
        onPassword={onPassword}
        onSignOut={leave}
        onVersions={() => setHistory(true)}
        onPreview={openPreview}
        onSave={save}
        onPublish={saveAndPublish}
      />
      <Slides
        disabled={!project}
        canvas={project?.canvas ?? DEFAULT_CANVAS}
        {...{ slides, contents, openId }}
        onOpen={openSlide}
        onAdd={() => setChoosing(true)}
        onDuplicate={duplicateSlide}
        onRemove={removeSlide}
        deleted={deleted.at(-1)?.slide.name}
        onRestore={() => restore.current()}
        onForget={() => setDeleted([])}
        onChange={(changed) => {
          setSlides(changed);
          edited();
        }}
      />
      <main>
        <div ref={container} />
      </main>
      <Inspector {...{ state, editor, busy }} slide={project ? openedSlide : undefined} number={openIndex + 1} onSlide={changeSlide} onVideo={addVideo} onBackgroundImage={addBackgroundImage} onReplaceImage={replaceImage} onKeep={keepAsTemplate} />
      {screens && <Screens onClose={() => { setScreens(false); setRound((n) => n + 1); }} />}
      {storage && <Storage onVersions={() => setHistory(true)} onClose={() => setStorage(false)} />}
      {history && <Versions onClose={() => { setHistory(false); setRound((n) => n + 1); void checkDraft(); }} />}
      {choosing && project && <Gallery canvas={project.canvas} brand={brand} onBrand={(next) => { setBrand(next); edited(); }} onChoose={addSlide} onClose={() => setChoosing(false)} />}
      {preview && project && <Preview {...preview} canvas={project.canvas} onClose={() => setPreview(null)} />}
    </div>
  );
}
