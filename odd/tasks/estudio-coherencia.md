# Estudio coherence pass — one skin for every surface

Issue #496 · Branch `docs/496-estudio-coherencia` · Continues #355

## Specs

S1. The human asked, verbatim: «mejora la ui ux con estas skills y generame un gentle design: 5 skills that force AI to design like a human: 1. Anti UI Slop uizze.com 2. ThinkUI thinkui.xyz 3. Taste Skill github.com/Leonxlnx/taste 4. Emil Design Engineering github.com/emilkowalski/s 5. Vercel Web Design Guidelines github.com/vercel-labs/ag».

S2. The human chose the surface, verbatim: «Una pasada de coherencia sobre todo el Estudio» — unify bar, panels and states with one system instead of a new screen.

S3. The human approved re-syncing `design/system.md` before designing.

S4. Every artboard is one self-contained HTML file: inline CSS, JS and SVG; system font stacks only; no external URL, CDN, remote font, image or script.

S5. Real content, never lorem ipsum: topic «Aprendizaje por refuerzo» (`content/aprendizaje-por-refuerzo/plan.json`), parts p1–p6 («El problema que solo existe en el tiempo», «Las cinco piezas», «Un paso completo», «Los cuatro conceptos que se confunden», «Explorar o explotar», «El retorno y el descuento»).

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

S11. The human approved implementing all three directions: «todos en paralelo». The three are one program of three surfaces on the same product, not three rewrites: the shared vocabulary ships first, then each surface consumes it.

S12. `studio/ui/studio.css` and `studio/ui/studio.js` are each a single shared file, so they admit one writer at a time. Order: (1) the shared vocabulary in `studio.css`; (2) home/temas/materias; (3) preferences; (4) reader chrome. No two writers touch the same file in the same step.

S13. Behaviour is preserved except where a direction says otherwise. Direction 01 merges the tasks panel and the tutor drawer into one sheet with a segmented switch — that merge is approved. Nothing else loses a user-visible capability, and no engine call, route or API changes.

S14. Every existing check keeps passing: `go test ./...` and the studio tests named by the exploration. Each changed rule gets one test that pins it; the diff adds no other tests.

S15. The design tokens are the ones in `design/system.md`: radius 0, step 8px, gutter 48px, control 40px (44 on a coarse pointer), one accent, one state vocabulary. No new colour, font or radius enters the CSS.

S16. Push and the pull request come last, as one PR for the whole program, after RDD assesses the range and any due review is resolved.

## Tasks

| ID | Task | Commit |
| --- | --- | --- |
| T1 | `design/system.html`: token board with the Studio's light/night palette, the five private families, the scale in use, radius, shadows, motion, the core components and the four live knobs | `docs(design): resync the design system with the eight stylesheets (#496)` |
| T2 | `design/estudio-coherencia/`: three coherence directions plus `design.json` | `docs(design): tres direcciones para una sola piel en el Estudio (#496)` |
| T3 | Verification: contrast, external URLs, states covered, manifest in sync | pending |

| T4 | `studio.css`: the shared vocabulary — one `.seg` closed-choice control, one `.tag` state family, one `.empty`, one disabled treatment, the plane tokens wired to the shell | `feat(studio): una familia de elección y otra de estado (#496)` |
| T5 | Home, temas and materias read as planes and rules: the card family becomes ruled rows (direction 02) | `feat(studio): inicio, temas y materias como planos y filas (#496)` |
| T6 | Preferences on the one control family, with one error, one empty and one disabled (direction 03) | `feat(studio): preferencias con una sola conducta (#496)` |
| T7 | Reader chrome: one bar and one shared sheet for tasks and tutor (direction 01) | pending |
| T8 | RDD assessment, push and the pull request for the whole program | pending |

## Log

L1. User request, verbatim: «mejora la ui ux con estas skills y generame un gentle design: 5 skills that force AI to design like a human: 1. Anti UI Slop uizze.com 2. ThinkUI thinkui.xyz 3. Taste Skill github.com/Leonxlnx/taste 4. Emil Design Engineering github.com/emilkowalski/s 5. Vercel Web Design Guidelines github.com/vercel-labs/ag».

L2. Decisions: surface = whole-Studio coherence (not one screen); `design/system.md` re-synced from the eight stylesheets; work happens in this checkout on `docs/496-estudio-coherencia` with work-unit commits (deliberate deviation from the isolated-worktree rule, because the canvas only serves `design/` from this checkout); new issue #496 published, related to closed #355.
L3. Slice boundary for publication: this branch is docs and design only, delivered as two reviewable slices — `docs(design): resync the design system with the eight stylesheets (#496)` (system.md + system.html) and `docs(design): tres direcciones para una sola piel en el Estudio (#496)` (three artboards + design.json + this document). 3,117 authored lines in total, past the ~400-line review slice, because a regenerated token document and a 1,028-line board are single artefacts that do not split further; the directions slice is three independent files. Delivery shape when publishing: one PR, two commits, review by commit.
L4. Verified: 18 text/background pairs at or above 4.5:1 (minimum 4.94:1) on the three artboards; 0 external references in all four HTML files; balanced tags; one primary action per screen; the board's 45 hexes all present in `design/system.md`; artboards and board served with status 200 through `localhost-share` bridge at `http://10.10.10.41:39588`.
L5. Slice boundary for the implementation program (recorded because the branch is past the ~400-line review slice): (1) `docs(design): tres direcciones…`, (2) `docs(design): resync the design system…`, (3) the two `fix(design)` commits after the two native reviews, (4) `feat(studio): una familia de elección y otra de estado (#496)` = T4, the shared vocabulary, (5) T5 home/temas/materias, (6) T6 preferences, (7) T7 reader chrome. Each slice is one reviewable unit; the PR carries them in order.
L6. Environment fact, measured: the studio suite needs Playwright browsers that this machine does not have (`/home/ale/.cache/ms-playwright/chromium_headless_shell-1248` absent), so `studio/question.test.mjs` fails at launch and the geometry tests in `studio/layout.test.mjs` cannot run at all. Baseline for the whole suite: 712 tests, 533 pass, 177 skipped, 2 fail (both the missing browser). Recorded so nobody attributes those two reds to a CSS change; every UI slice reports which of its locators these tests assert even when it cannot run them.
L7. RDD cannot review this program as one candidate, measured twice: `review.start` returns `lens_context_budget_exceeded` at preflight for the branch range (~3.6k authored lines), and scoping it to the code slice in a second worktree is re-expanded to the branch base by the provider on START, so the same stop returns. No authority is created and nothing needs repair (`mutation_outcome: none`), and retrying that scope cannot succeed. The offered continuation is a chained sequence of smaller candidates, so the delivery shape is **chained branches and PRs**, one base each: (1) `docs/496-estudio-coherencia` — design, system sync and this document; (2) `feat/496-estudio-code` stacked on it — T4+T5; (3) T6; (4) T7. Each PR is reviewable inside the budget and the merge order is the chain order. Recorded 2026-11-29 after the second identical stop.
L8. Third RDD gate, 2026-11-29: the candidate is again the whole branch (`sha256:a0012127…`, 12 paths, ~4.0k authored lines) and START at that size is a measured dead end — it returned `lens_context_budget_exceeded` at ~3.1k and at ~3.5k lines, so it was not attempted a third time. Inspect is clean and no authority exists, so nothing is owed or broken. Verified cause: the provider derives the candidate base from the branch, not from the worktree HEAD, so scoping to a smaller commit inside a worktree is re-expanded (recorded in L7). The only unblock is structural: land PR #1 (this docs branch, whose design and system ranges were already approved under lineages `review-b95b4b2d93fd2c34` and `review-c41411102b65b6fb`), then cut the code branch from the new `main` so its candidate is the code slice alone. That is why no further START is attempted until the chain exists.
L9. First run of the Studio geometry suite with Playwright installed locally (chromium-headless-shell v1248, the same build CI uses): `node --test studio/layout.test.mjs studio/tasks-ui.test.mjs studio/materias-ui.test.mjs` → **151 tests, 135 pass, 16 fail**. CI reported the same set, so the failures are real and not test-runner noise. The 16 span home layout, the reader title, muted-copy contrast on Inicio, the tutor panel width and window mode, task Detener/dismiss, the verdict thumbs and the feedback page, and the reader's task submission and abort — which is what a material rewrite of the shell looks like when the geometry net finally runs. Two of them (`exam topics…`, `malformed exam state…`) ran against the pre-fix test file (the `.tag` scoping fix landed mid-run) and must be re-checked. Nothing here is merged: PR #499 stays red until this list is empty or the offending slices are held back.
L10. Handoff, 2026-11-29. The Studio geometry net now runs **locally**, which it never did before this session: `npm install --global playwright@1.64.1 && playwright install chromium`, then `PLAYWRIGHT_MODULE=/home/ale/.local/lib/node_modules/playwright/index.mjs node --test --test-force-exit studio/layout.test.mjs studio/tasks-ui.test.mjs studio/materias-ui.test.mjs` (≈6.5 min, 151 tests). After the two versalita fixes (`3bf22bf`, `a899657`) the count stood at **140 pass / 11 fail**, and eight of those should be gone with `a899657` (the verdict, thumbs and feedback group read `innerText`, which applies `text-transform`; both families carried uppercase over sentences).

Open failures, each with its slice: the reader bar leaves the part title 69px short at 1440 because the segmented switch lives there (T7; the test encodes S3, so either the switch moves to the sheet head or the promise is renegotiated) · focus mode leaves the conversation at 967px instead of the window (T7) · muted copy composites onto a near-black ground on Inicio, `fg rgb(11,32,43) on bg rgb(1,1,1)`, so a plane token resolves dark where it should be light (T5, needs a live DOM read, not reasoning) · `home artboard … stay compact` (T5) · two tutor flows time out at 30 s and one reader submission fails (T7) · `layout.test.mjs` still expects the splitter's old accessible name, which T7 deliberately changed to «Ancho del panel» (test expectation, not a bug).

Delivery state: PR #497 merged (design). PR #499 (`code/496-p1`, tip `a899657`) is open and red on the Studio job only, with the other six jobs green. The human chose to split it — T4 (and T6 if it separates cleanly) shipping alone, T5 and T7 held — but the first cherry-pick onto `main` conflicted and the surgery was abandoned rather than attempted at the end of a long context; the branch is untouched and nothing was lost. Next session: either finish the eight failures, or do the split from a fresh state, where `git checkout -b code/496-core origin/main` followed by cherry-picking T4 (`cf7ecc6`), the TSP run (`378d7e7`) and the two versalita fixes is the intended path.
