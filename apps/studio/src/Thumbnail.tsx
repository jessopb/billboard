import { useEffect, useMemo, useRef } from 'react';
import { buildSlideDocument, mountSlide } from '@billboard/renderer';
import type { CanvasSize, SlideBackground, SlideContent } from '@billboard/schema';

/** The real slide, scaled down. The old picture stays until the new one is ready, so it never flickers. */
export function Thumbnail({ canvas, content, background: { backgroundColor, backgroundImage, backgroundVideo: video } }: { canvas: CanvasSize; content?: SlideContent; background: SlideBackground }) {
  const box = useRef<HTMLSpanElement>(null);
  const html = useMemo(() => content && buildSlideDocument(content, canvas, { backgroundColor, backgroundImage, backgroundVideo: video }),
    [content?.html, content?.css, canvas, backgroundColor, backgroundImage, video]);

  useEffect(() => {
    if (!html || !box.current) return;
    const holder = box.current;
    let drop = () => {};
    // Waits a moment, as choosing a colour sends many changes a second.
    const timer = setTimeout(() => {
      const slide = mountSlide({ srcdoc: html }, canvas, video);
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
  }, [html, canvas, video]);

  return <span ref={box} className="picture" style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }} inert />;
}
