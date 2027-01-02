import { useEffect, useMemo, useRef } from 'react';
import { buildSlideDocument, mountSlide } from '@billboard/renderer';
import { filesBase } from './api.ts';
import type { CanvasSize, SlideBackground, SlideContent } from '@billboard/schema';

interface Props { canvas: CanvasSize; content?: SlideContent; background: SlideBackground }

/** A slide from the editor or a template, scaled down. */
export function Thumbnail({ canvas, content, background: { backgroundColor, backgroundImage, backgroundVideo } }: Props) {
  const html = useMemo(() => content && buildSlideDocument(content, canvas, { backgroundColor, backgroundImage, backgroundVideo }, filesBase),
    // By text, as the editor makes a new object for every change.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [content?.html, content?.css, canvas, backgroundColor, backgroundImage, backgroundVideo]);
  return <Picture canvas={canvas} html={html} video={backgroundVideo} />;
}

/** The real slide, from its HTML or its address. The old picture stays until the new one is ready, so it never flickers. */
export function Picture({ canvas: { width, height }, html, src, video }: { canvas: CanvasSize; html?: string; src?: string; video?: string }) {
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!(html || src) || !box.current) return;
    const holder = box.current;
    let drop = () => {};
    // Waits a moment, as choosing a colour sends many changes a second.
    const timer = setTimeout(() => {
      const slide = mountSlide(src ? { src } : { srcdoc: html! }, { width, height }, video);
      // Slightly too large, so rounding never leaves a gap at the edge.
      const fit = () => slide.fit({ width: holder.clientWidth + 2, height: holder.clientHeight + 2 });
      fit();
      const old = [...holder.children];
      let current = true;
      slide.element.style.visibility = 'hidden';
      holder.append(slide.element);
      void slide.ready.then(() => {
        if (!current) return;
        slide.element.style.visibility = '';
        old.forEach((element) => element.remove());
      });
      const resized = new ResizeObserver(fit);
      resized.observe(holder);
      drop = () => {
        current = false;
        resized.disconnect();
        // Finished pictures are removed by their replacement.
        if (slide.element.style.visibility === 'hidden') slide.element.remove();
      };
    }, 100);
    return () => {
      clearTimeout(timer);
      drop();
    };
  }, [html, src, width, height, video]);

  return <span ref={box} className="picture" style={{ aspectRatio: `${width} / ${height}` }} inert />;
}
