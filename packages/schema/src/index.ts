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

const colourSchema = z.string().regex(/^#[0-9a-f]{6}$/i);

export const DEFAULT_BRAND_FONT = 'Montserrat';
/** What new slides from the built-in templates look like. Slides that exist never change with it. */
export const brandSchema = z.object({ main: colourSchema, accent: colourSchema, font: z.string().min(1).max(60) });
export type Brand = z.infer<typeof brandSchema>;

export const projectSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  title: z.string().min(1),
  canvas: canvasSchema,
  /** The templates' own colours when absent. */
  brand: brandSchema.optional(),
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
/** Whether the saved draft is what the screens are told to show. */
export const draftSchema = z.object({ published: z.boolean() });
export type Draft = z.infer<typeof draftSchema>;
/** A published version, as listed in Studio. */
export const versionSchema = manifestSchema
  .pick({ revisionId: true, title: true, publishedAt: true, canvas: true, slides: true })
  .extend({ active: z.boolean() });

/** Who is using Studio, and on which kind of service. */
export const sessionSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('local'), managedBy: z.string().nullable() }),
  z.object({
    mode: z.literal('central'),
    username: z.string().nullable(),
    /** Manages the service, and has no slides or screens. */
    admin: z.boolean(),
    /** Has to choose a password before anything else works. */
    mustChange: z.boolean(),
    /** Where slides load their files from, as browsers don't send the login along from inside a slide. */
    filesBase: z.string().regex(/^\/view\/[\w-]+\/$/).nullable(),
  }),
]);

/** A screen paired with an account, as listed in Studio. */
export const deviceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  online: z.boolean(),
  lastSeenAt: z.iso.datetime().nullable(),
  /** Set until a prepared screen first starts: when its setup key stops working. */
  setupUntil: z.iso.datetime().nullable(),
  /** Whether it has downloaded the account's active version. */
  current: z.boolean(),
  /** What its Player says is on the screen: the active version, another one, or nothing. */
  playing: z.enum(['current', 'other', 'nothing']),
  error: z.string().nullable(),
});

/** `codes` tells whether screens can also be added with a code, and `installer` whether the server offers the kiosk software. */
export const screensSchema = z.object({ screens: z.array(deviceSchema), codes: z.boolean(), installer: z.boolean() });
/** Suspended and cancelled customers can't sign in or publish. Their screens keep playing what they have. */
export const customerStatusSchema = z.enum(['active', 'suspended', 'cancelled']);
/** What a customer pays for. Without a number there is no limit. `renewsOn` is a reminder only. */
export const customerPlanSchema = z.object({
  plan: z.string().trim().max(60),
  maxScreens: z.int().min(0).max(200).nullable(),
  maxBytes: z.int().min(0).nullable(),
  renewsOn: z.iso.date().nullable(),
});
/** What a customer sees of that, with what they use now. */
export const usageSchema = customerPlanSchema.omit({ renewsOn: true }).extend({ screens: z.number(), bytes: z.number() });
/** A customer, as an administrator sees it: never what is on their slides. */
export const customerSchema = customerPlanSchema.extend({
  id: z.string(),
  name: z.string(),
  status: customerStatusSchema,
  screens: z.number(),
  online: z.number(),
  bytes: z.number(),
  lastSignInAt: z.iso.datetime().nullable(),
});
export const customerDetailsSchema = customerSchema.extend({
  /** Only for administrators. */
  notes: z.string(),
  devices: z.array(deviceSchema),
  users: z.array(z.object({ username: z.string(), lastSignInAt: z.iso.datetime().nullable(), mustChange: z.boolean() })),
  log: z.array(z.object({ at: z.iso.datetime(), actor: z.string(), action: z.string(), username: z.string() })),
});
/** A password made up by the server, shown to the administrator once. */
export const newLoginSchema = z.object({ username: z.string(), password: z.string() });

export const setupKeySchema = z.object({ setupKey: z.string() });

/** What the Player on a screen tells its local service: what it is showing, and what it could not show. */
export const playbackSchema = z.object({
  playing: z.uuid().nullable(),
  problem: z.object({ revisionId: z.uuid(), message: z.string().max(200) }).nullable(),
});

/**
 * What a screen tells the central service each time it checks in, and the answer. `revisionId` is
 * what it has downloaded; `playing` is what its Player confirmed.
 */
export const checkInSchema = z.object({ revisionId: z.uuid().nullable(), playing: z.uuid().nullable().default(null), error: z.string().max(300).nullable(), setupKey: z.string().max(100).optional() });
export const checkInReplySchema = z.discriminatedUnion('paired', [
  z.object({ paired: z.literal(false), code: z.string().max(20).nullable() }),
  z.object({ paired: z.literal(true), revisionId: z.uuid().nullable() }),
]);

export type CustomerStatus = z.infer<typeof customerStatusSchema>;
export type CustomerPlan = z.infer<typeof customerPlanSchema>;
export type Usage = z.infer<typeof usageSchema>;
export type Customer = z.infer<typeof customerSchema>;
export type CustomerDetails = z.infer<typeof customerDetailsSchema>;
export type NewLogin = z.infer<typeof newLoginSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type Playback = z.infer<typeof playbackSchema>;
export type Screens = z.infer<typeof screensSchema>;
export type Device = z.infer<typeof deviceSchema>;
export type Version = z.infer<typeof versionSchema>;
export type Template = z.infer<typeof templateSchema>;
export type Manifest = z.infer<typeof manifestSchema>;
