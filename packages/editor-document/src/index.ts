import type { Project } from '@billboard/schema';

/**
 * Checks the editor's saved document without loading the editor. This is the only code outside
 * Studio's editor folder that knows the document's layout; it covers what our editor produces
 * and refuses everything else.
 */
type EditorDocument = Project['editorDocument'];
type Json = Record<string, unknown>;

/** The message is written for the operator. */
export class EditorDocumentError extends Error {}

const IMAGE_PATH = /^assets\/[\w-]+\.(?:png|jpg|gif|webp)$/;
const ELEMENTS = new Set(['slide-text', 'slide-image', 'slide-shape']);
/** What typing and the text toolbar can create inside a text element. */
const TEXT_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'span', 'div', 'p', 'br']);
const TEXT_TYPES = new Set([undefined, '', 'text', 'default']);
/** Settings that only change how the editor behaves. */
const EDITOR_FLAGS = [
  'name', 'void', 'stylable', 'highlightable', 'selectable', 'hoverable', 'removable', 'copyable', 'draggable',
  'droppable', 'resizable', 'layerable', 'editable', 'badgable', 'status',
];
const COMPONENT_KEYS = new Set(['type', 'tagName', 'attributes', 'classes', 'components', 'content', ...EDITOR_FLAGS]);
const MAX_DEPTH = 40;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const damaged = (what: string) => new EditorDocumentError(`The slides can't be opened: ${what}.`);

function checkKeys(value: Json, allowed: Iterable<string>, what: string): void {
  const names = new Set(allowed);
  const extra = Object.keys(value).find((key) => !names.has(key));
  if (extra !== undefined) throw damaged(`${what} has an unsupported setting, "${extra.slice(0, 40)}"`);
}

/** Calls `visit` for every image element. Tolerates odd documents, so check first. */
function eachImage(document: EditorDocument, visit: (attributes: Json) => void): void {
  const walk = (component: unknown) => {
    if (!isObject(component)) return;
    if (component.type === 'slide-image' && isObject(component.attributes)) visit(component.attributes);
    list(component.components).forEach(walk);
  };
  for (const page of list(document.data.pages)) {
    if (isObject(page)) list(page.frames).forEach((frame) => isObject(frame) && walk(frame.component));
  }
}

function checkAttributes(component: Json, slide: string): void {
  const attributes = component.attributes ?? {};
  if (!isObject(attributes)) throw damaged(`${slide} is malformed`);
  const image = component.type === 'slide-image';
  checkKeys(attributes, image ? ['id', 'class', 'alt', 'title', 'src'] : ['id', 'class', 'title'], slide);
  if (Object.values(attributes).some((value) => typeof value !== 'string')) throw damaged(`${slide} is malformed`);
  if (image && !IMAGE_PATH.test(String(attributes.src))) {
    throw new EditorDocumentError(`${slide} has an image that isn't stored in Billboard, so it would not work offline.`);
  }
}

function checkText(component: unknown, slide: string, depth: number): void {
  if (!isObject(component) || depth > MAX_DEPTH) throw damaged(`${slide} is malformed`);
  if (component.type === 'textnode') {
    checkKeys(component, ['type', 'content'], slide);
    if (typeof component.content !== 'string') throw damaged(`${slide} is malformed`);
    return;
  }
  checkKeys(component, COMPONENT_KEYS, slide);
  const tag = component.tagName ?? 'div';
  if (!TEXT_TYPES.has(component.type as string | undefined) || !TEXT_TAGS.has(String(tag))) {
    const found = String(component.type || tag).slice(0, 40);
    throw new EditorDocumentError(`${slide} has something inside its text that Billboard doesn't support (${found}). Delete it and type the text again.`);
  }
  checkAttributes(component, slide);
  checkContent(component, slide);
  list(component.components).forEach((child) => checkText(child, slide, depth + 1));
}

function checkContent(component: Json, slide: string): void {
  if (component.components !== undefined && !Array.isArray(component.components)) throw damaged(`${slide} is malformed`);
  // The editor treats this as HTML, so allow only plain words.
  if (component.content !== undefined && (typeof component.content !== 'string' || /[<&]/.test(component.content))) {
    throw damaged(`${slide} contains unsupported markup`);
  }
}

function checkElement(component: unknown, slide: string): void {
  if (!isObject(component)) throw damaged(`${slide} is malformed`);
  if (!ELEMENTS.has(String(component.type))) throw damaged(`${slide} has an unsupported element`);
  checkKeys(component, COMPONENT_KEYS, slide);
  if (component.tagName !== undefined && !['div', 'img'].includes(String(component.tagName))) throw damaged(`${slide} has an unsupported element`);
  checkAttributes(component, slide);
  checkContent(component, slide);
  const children = list(component.components);
  if (component.type === 'slide-text') children.forEach((child) => checkText(child, slide, 0));
  else if (children.length || component.content) throw damaged(`${slide} is malformed`);
}

function checkStyles(styles: unknown): void {
  if (styles !== undefined && !Array.isArray(styles)) throw damaged('the styles are malformed');
  for (const rule of list(styles)) {
    if (!isObject(rule) || !isObject(rule.style)) throw damaged('the styles are malformed');
    checkKeys(rule, ['selectors', 'style'], 'a style');
    const selectors = list(rule.selectors);
    if (!selectors.length || !selectors.every((name) => typeof name === 'string' && /^[#.][\w-]+$/.test(name))) {
      throw damaged('a style applies to something unsupported');
    }
    for (const [name, value] of Object.entries(rule.style)) {
      // No functions that load files, and nothing that could end the declaration early.
      const safe = /^-{0,2}[a-z][\w-]*$/i.test(name) && ['string', 'number'].includes(typeof value) && !/[\\<{};@]|(?:url|src|image|image-set)\s*\(/i.test(String(value));
      if (!safe) throw damaged(`a style has an unsupported value for "${name.slice(0, 40)}"`);
    }
  }
}

/** Throws an EditorDocumentError unless Studio can open the project and play it offline. */
export function checkEditorDocument(project: Project): void {
  const { engine, data } = project.editorDocument;
  if (engine !== 'grapesjs') throw damaged('they were made with a different editor');
  checkKeys(data, ['pages', 'styles', 'assets', 'symbols', 'dataSources'], 'the presentation');
  for (const key of ['symbols', 'dataSources']) if (list(data[key]).length) throw damaged(`${key} are not supported`);

  const pages = new Map<unknown, unknown>();
  for (const page of list(data.pages)) {
    if (!isObject(page) || pages.has(page.id)) throw damaged('a slide is malformed or appears twice');
    pages.set(page.id, page);
  }
  if (pages.size !== project.slides.length) throw damaged("the slide list and the slides don't match");
  for (const { id, name } of project.slides) {
    const page = pages.get(id);
    const slide = `Slide "${name}"`;
    if (!isObject(page)) throw damaged(`${slide} has no content`);
    checkKeys(page, ['id', 'frames', 'type'], slide);
    const [frame, ...others] = list(page.frames);
    const root = isObject(frame) ? frame.component : undefined;
    // An untouched new slide may have no component yet.
    if (!isObject(frame) || others.length || (root !== undefined && !isObject(root))) throw damaged(`${slide} is malformed`);
    checkKeys(frame, ['id', 'component'], slide);
    if (!root) continue;
    if (root.type !== 'wrapper') throw damaged(`${slide} is malformed`);
    checkKeys(root, ['type', 'components', 'attributes', 'classes', 'head', 'docEl', ...EDITOR_FLAGS], slide);
    checkAttributes(root, slide);
    if (JSON.stringify([root.head ?? { type: 'head' }, root.docEl ?? { tagName: 'html' }]) !== '[{"type":"head"},{"tagName":"html"}]') {
      throw damaged(`${slide} has an unsupported page header`);
    }
    if (root.components !== undefined && !Array.isArray(root.components)) throw damaged(`${slide} is malformed`);
    list(root.components).forEach((component) => checkElement(component, slide));
  }
  checkStyles(data.styles);
}

/** Paths of every image the slides use. */
export function listImages(document: EditorDocument): string[] {
  const images = new Set<string>();
  eachImage(document, (attributes) => images.add(String(attributes.src)));
  return [...images];
}

/** Names of every font family the slides choose. */
export function listFonts(document: EditorDocument): string[] {
  const families = list(document.data.styles).flatMap((rule) => {
    const value = isObject(rule) && isObject(rule.style) ? rule.style['font-family'] : undefined;
    return typeof value === 'string' ? value.split(',').map((name) => name.trim().replace(/^["']|["']$/g, '')) : [];
  });
  return [...new Set(families)];
}

/** A copy that points to images under new names. Ordinary text is never touched. */
export function renameImages(document: EditorDocument, names: ReadonlyMap<string, string>): EditorDocument {
  const copy = structuredClone(document);
  eachImage(copy, (attributes) => {
    attributes.src = names.get(String(attributes.src)) ?? attributes.src;
  });
  // The editor's own image list is unused, and could hold old names.
  copy.data.assets = [];
  return copy;
}
