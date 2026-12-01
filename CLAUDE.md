# RF Lab — instructions for Claude

- **Read `docs/DESIGN.md` first.** It records every design decision and is the source of truth.
- The MVP design is **approved** (2026-12-01) and being built. Anything outside the MVP is still design: discuss
  and mock up before coding.
- When a decision is made or changed, update `docs/DESIGN.md` in the same session.
- Stack: TypeScript + Vite, no UI framework. `src/sim/` = simulation (pure, tested), `src/ui/` = interface.
- Before pushing: `npm run typecheck && npm test && npm run build`.
- The Python engine (PR #1, branch `engine`) is kept unmerged as a reference for the maths.
