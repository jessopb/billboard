import { BookOpen, ChevronDown, Server, Tv } from 'lucide-react';

export function HelpMenu() {
  return (
    <>
      <button className="quiet opens" popoverTarget="help-menu">Help<ChevronDown /></button>
      <div id="help-menu" popover="auto" className="menu" onClick={(event) => event.currentTarget.hidePopover()}>
        <a className="button quiet" href="/help.html" target="_blank" rel="noreferrer"><BookOpen />Studio guide</a>
        <a className="button quiet" href="/help.html#kiosk" target="_blank" rel="noreferrer"><Tv />Connect a kiosk</a>
        <a className="button quiet" href="/help.html#deploy" target="_blank" rel="noreferrer"><Server />Deploy with d.ry</a>
      </div>
    </>
  );
}
