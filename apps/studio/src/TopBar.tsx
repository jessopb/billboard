import { HelpMenu } from './HelpMenu.tsx';
import type { ReactNode, RefObject } from 'react';
import { ChevronDown, Download, HardDrive, History, Image, KeyRound, LogOut, MonitorPlay, Play, Redo2, Save, Shapes, Tv, Type, Undo2, Upload, Video } from 'lucide-react';
import { FileButton } from './FileButton.tsx';
import { ShapeButtons } from './ShapeButtons.tsx';
import type { SlideEditor } from './editor/index.ts';
import type { Status } from './useTask.ts';

interface Props {
  title: string;
  ready: boolean;
  busy: boolean;
  status: Status;
  hasVideo: boolean;
  editor: RefObject<SlideEditor | null>;
  onImage(file: File): void;
  onVideo(file: File): void;
  onImport(file: File): void;
  onExport(): void;
  onVersions(): void;
  username?: string;
  onScreens(): void;
  onStorage(): void;
  onPassword(): void;
  onSignOut(): void;
  onPreview(): void;
  onSave(): void;
  onPublish(): void;
}

export const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';
export const VIDEO_TYPES = 'video/mp4,video/webm,.mp4,.webm';

export function TopBar({ title, ready, busy, status, hasVideo, editor, username, ...on }: Props) {
  const add = (label: string, icon: ReactNode, onClick: () => void) => (
    <button className="quiet" disabled={!ready} aria-label={`Add ${label.toLowerCase()}`} onClick={onClick}>{icon}{label}</button>
  );
  return (
    <header>
      <div className="title">
        <h1>{title}</h1>
        {username && <p title={`Signed in as ${username}`}>Signed in as {username}</p>}
      </div>

      <div className="group" role="group" aria-label="Menus">
        <button className="quiet opens" popoverTarget="file-menu">File<ChevronDown /></button>
        <div id="file-menu" popover="auto" className="menu" onClick={(e) => e.currentTarget.hidePopover()}>
          <FileButton className="quiet" label="Import…" inputLabel="Presentation file" accept=".zip,application/zip" disabled={busy} onFile={on.onImport}>
            <Upload />Import…
          </FileButton>
          <button className="quiet" disabled={!ready || busy} onClick={on.onExport}><Download />Export published</button>
          <button className="quiet" onClick={on.onVersions}><History />Published versions…</button>
          {username && <button className="quiet" onClick={on.onStorage}><HardDrive />Storage…</button>}
          {username && <button className="quiet" onClick={on.onPassword}><KeyRound />Change password…</button>}
          {username && <button className="quiet" onClick={on.onSignOut}><LogOut />Sign out {username}</button>}
        </div>
        <HelpMenu />
      </div>

      <div className="group" role="group" aria-label="Add">
        {add('Text', <Type />, () => editor.current?.addText())}
        <FileButton className="quiet" label="Add image" inputLabel="Image file" accept={IMAGE_TYPES} disabled={!ready || busy} onFile={on.onImage}>
          <Image />Image
        </FileButton>
        <button className="quiet" disabled={!ready} aria-label="Add shape" popoverTarget="shape-menu"><Shapes />Shape<ChevronDown className="chevron" /></button>
        <div id="shape-menu" popover="auto" className="menu shapes" role="group" aria-label="Shapes" onClick={(e) => e.target !== e.currentTarget && e.currentTarget.hidePopover()}>
          <ShapeButtons verb="Add" onChoose={(id) => editor.current?.addShape(id)} />
        </div>
        <FileButton className="quiet" label={hasVideo ? 'Replace video' : 'Add video'} inputLabel="Video file" accept={VIDEO_TYPES} disabled={!ready || busy} onFile={on.onVideo}>
          <Video />Video
        </FileButton>
      </div>

      <div className="group" role="group" aria-label="History">
        <button className="quiet icon" disabled={!ready} aria-label="Undo" title="Undo (Ctrl+Z)" onClick={() => editor.current?.undo()}><Undo2 /></button>
        <button className="quiet icon" disabled={!ready} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" onClick={() => editor.current?.redo()}><Redo2 /></button>
      </div>

      <p className={`status ${status.tone}`} role="status" title={status.text}>{status.text}</p>

      <div className="group compact">
        {username && <button className="quiet" title="Screens" onClick={on.onScreens}><Tv /><span>Screens</span></button>}
        <a className="button quiet" href="/player/" target="_blank" rel="noreferrer" title="Open the player in a new tab"><MonitorPlay /><span>Player</span></a>
        <button className="quiet" title="Preview this slide" disabled={!ready} onClick={on.onPreview}><Play /><span>Preview</span></button>
      </div>
      <div className="group">
        <button disabled={busy || !ready} title="Save (Ctrl+S)" onClick={on.onSave}><Save />Save</button>
        <button className="primary" disabled={busy || !ready} onClick={on.onPublish}>Publish</button>
      </div>
    </header>
  );
}
