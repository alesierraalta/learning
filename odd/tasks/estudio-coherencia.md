# Estudio coherence pass — one skin for every surface

Issue #496 · Branch `docs/496-estudio-coherencia` · Continues #355

## Specs

S1. The human asked, verbatim: «mejora la ui ux con estas skills y generame un gentle design: 5 skills that force AI to design like a human: 1. Anti UI Slop uizze.com 2. ThinkUI thinkui.xyz 3. Taste Skill github.com/Leonxlnx/taste 4. Emil Design Engineering github.com/emilkowalski/s 5. Vercel Web Design Guidelines github.com/vercel-labs/ag».

S2. The human chose the surface, verbatim: «Una pasada de coherencia sobre todo el Estudio» — unify bar, panels and states with one system instead of a new screen.

S3. The human approved re-syncing `design/system.md` before designing.

S4. Every artboard is one self-contained HTML file: inline CSS, JS and SVG; system font stacks only; no external URL, CDN, remote font, image or script.

S5. Real content, never lorem ipsum: topic «Aprendizaje por refuerzo» (`content/aprendizaje-por-refuerzo/plan.json`), parts p1–p6 («El problema que solo existe en el tiempo», «Las cinco piezas», «Un paso completo», «Los cuatro conceptos que se confunden», «Explorar o explotar»).

S6. Every value comes from `design/system.md`; no direction invents a token, colour or font.

S7. Accessible: semantic landmarks, WCAG AA contrast, visible focus, `prefers-reduced-motion` respected, `tabular-nums` for figures.

S8. Three directions by default, differing in structure or visual strategy (not in colour), each labelled with its tradeoff.

S9. The canvas serves `design/` from this checkout, so the design lives in `design/estudio-coherencia/`.

S10. The five named rule sets, as applied:

- **Anti UI Slop (uizze)** — work from the product and its states: name the audience, the primary task and the states that must exist (vacío, cargando, error, hecho, tu turno, deshabilitado); finish with a bounded visual gate, and report what could not be rendered.
- **ThinkUI** — no invented references: the two entries are commercial reference libraries (paid MCP / corpus); the direction may name the real product it follows, never fake a screenshot or quote.
- **Taste Skill** — one system: one button pair, one card family, one radius scale, one link look; no caption under a visual; content edges equal; hover/press answers the pointer.
- **Emil Design Engineering** — motion answers input, not scroll: hero enters once, `ease-out` for entrances, `transform`/`opacity` only, no `ease-in` on enter, nothing fades in per section, reduced motion rests.
- **Vercel Web Design Guidelines** — `:focus-visible` ring, semantic elements, labelled controls, `tabular-nums`, `color-scheme`, touch targets ≥44px, no layout shift.

## Tasks

| ID | Task | Commit |
| --- | --- | --- |
| T1 | `design/system.html`: token board with the Studio's light/night palette, the five private families, the scale in use, radius, shadows, motion, the core components and the four live knobs | `docs(design): resync the design system with the nine stylesheets (#496)` |
| T2 | `design/estudio-coherencia/`: three coherence directions plus `design.json` | `docs(design): tres direcciones para una sola piel en el Estudio (#496)` |
| T3 | Verification: contrast, external URLs, states covered, manifest in sync | pending |

## Log

L1. User request, verbatim: «mejora la ui ux con estas skills y generame un gentle design: 5 skills that force AI to design like a human: 1. Anti UI Slop uizze.com 2. ThinkUI thinkui.xyz 3. Taste Skill github.com/Leonxlnx/taste 4. Emil Design Engineering github.com/emilkowalski/s 5. Vercel Web Design Guidelines github.com/vercel-labs/ag».

L2. Decisions: surface = whole-Studio coherence (not one screen); `design/system.md` re-synced from the nine stylesheets; work happens in this checkout on `docs/496-estudio-coherencia` with work-unit commits (deliberate deviation from the isolated-worktree rule, because the canvas only serves `design/` from this checkout); new issue #496 published, related to closed #355.
