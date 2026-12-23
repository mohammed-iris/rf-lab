import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-600.css";
import "@fontsource/jetbrains-mono/latin-700.css";
import "@fontsource/space-grotesk/latin-600.css";
import "@fontsource/space-grotesk/latin-700.css";
import "./style.css";
import { Store } from "./ui/state";
import { MapView } from "./ui/mapview";
import { renderBottom, renderLeft, renderRight } from "./ui/panels";
import { EXAMPLES } from "./sim/examples";
import { parseScenario } from "./sim/model";
import { h, watchInput } from "./ui/dom";

declare const __APP_VERSION__: string;
const REPO = "mohammed-iris/rf-lab";

const store = new Store();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const left = $("left");
const right = $("right");
const bottom = $("bottom");
const map = new MapView($("mapwrap"), store);

// --- header ---------------------------------------------------------------------------------------------------

$("version").textContent = `v${__APP_VERSION__}`;
const modeBtns = { config: $("mode-config"), live: $("mode-live") };
modeBtns.config.addEventListener("click", () => store.setMode("config"));
modeBtns.live.addEventListener("click", () => store.setMode("live"));

const examples = $<HTMLSelectElement>("examples");
examples.append(h("option", { value: "" }, "Examples…"), ...EXAMPLES.map((e) => h("option", { value: e.id }, e.label)));
examples.addEventListener("change", () => {
  const ex = EXAMPLES.find((e) => e.id === examples.value);
  if (ex) store.load(ex.make());
  examples.value = "";
});

$("save").addEventListener("click", () => {
  const sc = store.st.scenario;
  const blob = new Blob([JSON.stringify(sc, null, 2)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `${sc.name.replace(/[^\w-]+/g, "-").toLowerCase() || "scenario"}.rflab.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
const file = $<HTMLInputElement>("file");
$("load").addEventListener("click", () => file.click());
file.addEventListener("change", async () => {
  const f = file.files?.[0];
  if (!f) return;
  try {
    store.load(parseScenario(await f.text()));
  } catch (e) {
    alert(`Couldn't load ${f.name}: ${(e as Error).message}`);
  }
  file.value = "";
});

$("zin").addEventListener("click", () => map.zoom(1 / 1.4));
$("zout").addEventListener("click", () => map.zoom(1.4));
$("zfit").addEventListener("click", () => map.reset());

// --- rendering ------------------------------------------------------------------------------------------------

function renderScale() {
  const el = $("scale");
  const kmPerPx = Number(map.svg.style.getPropertyValue("--k")) || 0.1;
  const target = kmPerPx * 120;
  const nice = [0.5, 1, 2, 5, 10, 20, 50].find((x) => x >= target * 0.6) ?? 50;
  el.style.width = `${nice / kmPerPx}px`;
  el.textContent = `${nice} km`;
}

function renderAll() {
  modeBtns.config.setAttribute("aria-pressed", String(store.st.mode === "config"));
  modeBtns.live.setAttribute("aria-pressed", String(store.st.mode === "live"));
  modeBtns.config.classList.toggle("active", store.st.mode === "config");
  modeBtns.live.classList.toggle("active", store.st.mode === "live");
  document.body.dataset.mode = store.st.mode;
  map.render();
  renderLeft(left, store);
  renderRight(right, store);
  renderBottom(bottom, store);
  renderScale();
}

let panelTimer = 0;
store.on((why) => {
  if (why === "drag") {
    // keep the map smooth while dragging; refresh the panels a few times a second
    map.render();
    if (!panelTimer)
      panelTimer = window.setTimeout(() => {
        panelTimer = 0;
        renderRight(right, store);
        renderBottom(bottom, store);
      }, 150);
    return;
  }
  renderAll();
});
new ResizeObserver(() => renderScale()).observe($("mapwrap"));
$("mapwrap").addEventListener("wheel", () => requestAnimationFrame(renderScale), { passive: true });

// --- clock (Live mode) ----------------------------------------------------------------------------------------

let last = performance.now();
let sinceEval = 0;
let sinceLeft = 0;
function frame(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (store.tick(dt)) {
    sinceEval += dt;
    sinceLeft += dt;
    if (sinceEval > 0.25) {
      sinceEval = 0;
      const before = store.st.ev.flows.map((f) => f.connected).join();
      store.recompute(store.st.scenario.satellite.mode === "LEO" ? "satellite moved" : undefined);
      const after = store.st.ev.flows.map((f) => f.connected).join();
      if (before !== after) renderAll();
    }
    if (sinceLeft > 1) {
      sinceLeft = 0;
      renderLeft(left, store);
      renderBottom(bottom, store);
      renderRight(right, store);
      map.render();
    }
  }
  map.animate(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    (document.activeElement as HTMLElement | null)?.blur();
    store.startPlacing(null);
    store.select(null);
  }
});

watchInput(renderAll);
renderAll();

// --- new version available? -----------------------------------------------------------------------------------

fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
  .then((r) => (r.ok ? r.json() : null))
  .then((d) => {
    const latest = String(d?.tag_name ?? "").replace(/^v/, "");
    const newer = (a: string, b: string) => {
      const pa = a.split(".").map(Number);
      const pb = b.split(".").map(Number);
      for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
      return false;
    };
    if (/^\d+\.\d+\.\d+$/.test(latest) && newer(latest, __APP_VERSION__)) {
      const a = $<HTMLAnchorElement>("update");
      a.hidden = false;
      a.href = `https://github.com/${REPO}/releases/latest`;
      a.textContent = `v${latest} available`;
    }
  })
  .catch(() => {
    /* offline: no update check */
  });
