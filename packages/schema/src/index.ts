import { z } from 'zod';

export const canvasSchema = z.object({
  width: z.int().positive().max(7680),
  height: z.int().positive().max(7680),
});

const videoPathSchema = z.string().regex(/^assets\/[\w-]+\.(?:mp4|webm)$/);

const imagePathSchema = z.string().regex(/^assets\/[\w-]+\.(?:png|jpg|gif|webp)$/);

export const slideSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  durationMs: z.int().positive(),
  /** White when absent. */
  backgroundColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  /** Fills the slide, cropped where its shape differs. */
  backgroundImage: imagePathSchema.optional(),
  /** Plays muted and looping behind everything on the slide, filling the screen. */
  backgroundVideo: videoPathSchema.optional(),
});

export const projectSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  title: z.string().min(1),
  canvas: canvasSchema,
  /** Playback order. Each ID matches one slide inside the editor document. */
  slides: z
    .array(slideSchema)
    .min(1)
    .refine((slides) => new Set(slides.map((slide) => slide.id)).size === slides.length, 'Slide IDs must be unique'),
  /**
   * The editor's own document. Only Studio's editor adapter and `packages/editor-document` may
   * look inside `data`; everything else passes it on untouched.
   */
  editorDocument: z.object({ engine: z.string().min(1), data: z.record(z.string(), z.unknown()) }),
});

export type CanvasSize = z.infer<typeof canvasSchema>;
export type Slide = z.infer<typeof slideSchema>;
export type SlideBackground = Pick<Slide, 'backgroundColor' | 'backgroundImage' | 'backgroundVideo'>;
export type Project = z.infer<typeof projectSchema>;

/** One slide's playback markup, as produced by the editor. No editor-specific data. */
export const slideContentSchema = z.object({ id: z.string().min(1), html: z.string(), css: z.string() });

/** A slide to start new ones from. Kept as a one-slide project, so the same checks apply. */
export const templateSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(60),
  project: projectSchema.refine((project) => project.slides.length === 1, 'A template has exactly one slide'),
  /** For showing the template without opening it in the editor. */
  content: slideContentSchema,
});

/** Describes one immutable published revision. Paths are relative to the revision folder. */
export const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  presentationId: z.string().min(1),
  revisionId: z.uuid(),
  title: z.string(),
  publishedAt: z.iso.datetime(),
  canvas: canvasSchema,
  slides: z.array(z.object({ id: z.string(), path: z.string(), durationMs: z.int().positive(), backgroundVideo: videoPathSchema.optional() })).min(1),
  /** Every other file in the revision, with its SHA-256 checksum. */
  files: z.array(z.object({ path: z.string(), sha256: z.string() })),
});

export type SlideContent = z.infer<typeof slideContentSchema>;
/** A published version, as listed in Studio. */
export const versionSchema = manifestSchema
  .pick({ revisionId: true, title: true, publishedAt: true, canvas: true, slides: true })
  .extend({ active: z.boolean() });

export type Version = z.infer<typeof versionSchema>;
export type Template = z.infer<typeof templateSchema>;
export type Manifest = z.infer<typeof manifestSchema>;
