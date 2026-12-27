import { z } from 'zod';

export const canvasSchema = z.object({
  width: z.int().positive().max(7680),
  height: z.int().positive().max(7680),
});

export const slideSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  durationMs: z.int().positive(),
});

export const projectSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  title: z.string().min(1),
  canvas: canvasSchema,
  /** Playback order. Each ID matches one slide inside the editor document. */
  slides: z.array(slideSchema).min(1),
  /**
   * The editor's own document. Only the Studio's editor adapter may look inside `data`;
   * everything else stores and passes it on untouched.
   */
  editorDocument: z.object({ engine: z.string().min(1), data: z.record(z.string(), z.unknown()) }),
});

export type CanvasSize = z.infer<typeof canvasSchema>;
export type Slide = z.infer<typeof slideSchema>;
export type Project = z.infer<typeof projectSchema>;
