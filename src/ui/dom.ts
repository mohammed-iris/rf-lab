// Tiny DOM helpers (no framework).

type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown>;

function append(el: Element, c: Child) {
  if (c === null || c === undefined || c === false) return;
  if (Array.isArray(c)) c.forEach((x) => append(el, x));
  else if (c instanceof Node) el.appendChild(c);
  else el.appendChild(document.createTextNode(String(c)));
}

function setAttrs(el: Element, attrs: Attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === "style" && typeof v === "object") Object.assign((el as HTMLElement).style, v);
    else if (k === "value" && "value" in el) (el as HTMLInputElement).value = String(v);
    else if (k === "checked" && "checked" in el) (el as HTMLInputElement).checked = !!v;
    else if (k === "selected" && "selected" in el) (el as HTMLOptionElement).selected = !!v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  children.forEach((c) => append(el, c));
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  setAttrs(el, attrs);
  children.forEach((c) => append(el, c));
  return el;
}

// The panels are rebuilt whenever something changes, up to several times a second. Rebuilding must not take away
// what the user is holding: a slider being dragged, a button being pressed, or text being typed.
let held: Element | null = null; // under the pressed mouse button or finger
let editing: Element | null = null; // typed in, not yet confirmed
let skipped = false;

/** Call once. `redraw` runs when a rebuild was put off and the user has let go. */
export function watchInput(redraw: () => void) {
  const catchUp = () => setTimeout(() => {
    if (skipped && !held && !editing) {
      skipped = false;
      redraw();
    }
  });
  const on = (type: string, f: (e: Event) => void) => window.addEventListener(type, f, true);
  on("pointerdown", (e) => (held = e.target as Element));
  for (const t of ["pointerup", "pointercancel", "blur"]) on(t, (e) => {
    if (t === "blur" && e.target !== window) return; // only when the whole window loses focus
    held = null;
    catchUp();
  });
  on("input", (e) => (editing = e.target as Element));
  // Wait until the focus has moved on: Tab must land on a field that is still on the page.
  for (const t of ["change", "focusout"]) on(t, (e) => {
    editing = e.target as Element;
    setTimeout(() => { editing = null; catchUp(); });
  });
}

/** Rebuild a panel, keeping the keyboard focus where it was. */
export function rebuild(target: Element, ...children: Child[]) {
  if ((held && held !== target && target.contains(held)) || (editing && target.contains(editing))) {
    skipped = true;
    return;
  }
  const path: number[] = [];
  let el = document.activeElement;
  if (el && el !== target && target.contains(el))
    for (; el && el !== target; el = el.parentElement) path.unshift([...el.parentElement!.children].indexOf(el));
  const tag = path.length ? document.activeElement!.tagName : "";
  replace(target, ...children);
  if (!path.length) return;
  let next: Element | undefined = target;
  for (const i of path) next = next?.children[i];
  if (next?.tagName === tag) (next as HTMLElement).focus({ preventScroll: true });
}

export function replace(target: Element, ...children: Child[]) {
  target.replaceChildren();
  children.forEach((c) => append(target, c));
}

export function fmtTime(t: number): string {
  const sec = Math.max(0, Math.floor(t));
  const hh = String(Math.floor(sec / 3600)).padStart(2, "0");
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function fmtDuration(t: number): string {
  if (!isFinite(t)) return "always";
  const sec = Math.max(0, Math.round(t));
  const m = Math.floor(sec / 60);
  return m ? `${m} min ${String(sec % 60).padStart(2, "0")} s` : `${sec} s`;
}
