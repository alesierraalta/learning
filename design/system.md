# Studio design system — read-only sync

Synced 2026-11-29 from 8 stylesheets (4,088 lines). No source was edited: every value below is what the stylesheet declares, at the line named.

| Source | Lines | Role |
| --- | --- | --- |
| `studio/ui/studio.css` | 1468 | Studio chrome, both themes |
| `integrations/pi/view/app.css` | 465 | Reader page |
| `integrations/pi/kit/kit.css` | 865 | Rich-piece kit, legacy layer and paper skin |
| `integrations/pi/kit/stage.css` | 198 | Stage piece |
| `integrations/pi/kit/lanes.css` | 344 | Lanes piece |
| `integrations/pi/kit/codestep.css` | 253 | Code-step piece |
| `integrations/pi/kit/tablestep.css` | 267 | Table-step piece |
| `integrations/pi/kit/guided.css` | 228 | Guided-piece |

## What changed since the previous sync

The previous document listed 60 tokens across three stylesheets. The product now declares **168 distinct token names** in 8 stylesheets (386 declarations). Three things drifted, and each is a fact of the sources, not a proposal:

1. **Five rich-piece families were never documented**: `--lk-stage-*` (13), `--lk-ln-*` (22), `--lk-cs-*` (21), `--lk-ts-*` (25), `--lk-gd-*` (17) — 98 declarations that re-declare the product's palette privately, once per module.
2. **Two documented values moved**: `--muted` is now `rgba(15, 46, 61, .70)` (`studio/ui/studio.css:8`) and `--accent` is now `var(--blue)` (`:30`), not the literal `#004276`.
3. **The Studio grew a plane and column layer**: `--col-tasks`, `--col-chat`, `--plane-page`, `--plane-rail`, `--plane-frame` (`studio/ui/studio.css:1383-1397`), none of them in the old document.

The line numbers in this document are current for the commit that carries it. A later edit to any stylesheet makes a row stale; re-run the sync rather than trusting a stale line.

## Studio chrome — `studio/ui/studio.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--ink` | `#0F2E3D` | `studio/ui/studio.css:5` | root |
| `--slate` | `#3F5B69` | `studio/ui/studio.css:6` | root |
| `--slate2` | `#5A7481` | `studio/ui/studio.css:7` | root |
| `--muted` | `rgba(15, 46, 61, .70)` | `studio/ui/studio.css:8` | root |
| `--meta` | `#555555` | `studio/ui/studio.css:9` | root |
| `--line` | `rgba(15, 46, 61, .18)` | `studio/ui/studio.css:10` | root |
| `--soft` | `#F6F7F7` | `studio/ui/studio.css:11` | root |
| `--soft2` | `#FAFBFB` | `studio/ui/studio.css:12` | root |
| `--paper` | `#ffffff` | `studio/ui/studio.css:13` | root |
| `--blue` | `#004276` | `studio/ui/studio.css:14` | root |
| `--blue-s` | `#E7EDF2` | `studio/ui/studio.css:15` | root |
| `--green` | `#21594F` | `studio/ui/studio.css:16` | root |
| `--green-s` | `#E9F0EE` | `studio/ui/studio.css:17` | root |
| `--amber` | `#8A6B3F` | `studio/ui/studio.css:18` | root |
| `--amber-s` | `#F4EFE7` | `studio/ui/studio.css:19` | root |
| `--red` | `#DD4A68` | `studio/ui/studio.css:20` | root |
| `--red-s` | `#FBEAEE` | `studio/ui/studio.css:21` | root |
| `--gold` | `#a67f59` | `studio/ui/studio.css:22` | root |
| `--on-ink` | `#ffffff` | `studio/ui/studio.css:24` | root |
| `--accent` | `var(--blue)` | `studio/ui/studio.css:30` | root |
| `--ink` | `#E4EDF1` | `studio/ui/studio.css:1096` | theme dark |
| `--slate` | `#B7C9D1` | `studio/ui/studio.css:1097` | theme dark |
| `--slate2` | `#92A8B2` | `studio/ui/studio.css:1098` | theme dark |
| `--muted` | `rgba(228, 237, 241, .62)` | `studio/ui/studio.css:1099` | theme dark |
| `--meta` | `#9AAFB8` | `studio/ui/studio.css:1100` | theme dark |
| `--line` | `rgba(228, 237, 241, .16)` | `studio/ui/studio.css:1101` | theme dark |
| `--soft` | `#142228` | `studio/ui/studio.css:1102` | theme dark |
| `--soft2` | `#111E24` | `studio/ui/studio.css:1103` | theme dark |
| `--paper` | `#0D191F` | `studio/ui/studio.css:1104` | theme dark |
| `--blue` | `#8FC2E3` | `studio/ui/studio.css:1105` | theme dark |
| `--blue-s` | `#12242F` | `studio/ui/studio.css:1106` | theme dark |
| `--green` | `#83C7B0` | `studio/ui/studio.css:1107` | theme dark |
| `--green-s` | `#11241E` | `studio/ui/studio.css:1108` | theme dark |
| `--amber` | `#DCBB8C` | `studio/ui/studio.css:1109` | theme dark |
| `--amber-s` | `#241E15` | `studio/ui/studio.css:1110` | theme dark |
| `--red` | `#EE8FA5` | `studio/ui/studio.css:1111` | theme dark |
| `--red-s` | `#2A151C` | `studio/ui/studio.css:1112` | theme dark |
| `--gold` | `#D8B892` | `studio/ui/studio.css:1113` | theme dark |
| `--on-ink` | `#0D191F` | `studio/ui/studio.css:1114` | theme dark |
| `--paper` | `#000000` | `studio/ui/studio.css:1117` | theme black |
| `--on-ink` | `#000000` | `studio/ui/studio.css:1117` | theme black |
| `--plane-page` | `var(--soft)` | `studio/ui/studio.css:1386` | body.reader-columns |
| `--plane-rail` | `color-mix(in srgb, var(--ink) 4%, var(--paper))` | `studio/ui/studio.css:1388` | body.reader-columns |
| `--plane-frame` | `var(--paper)` | `studio/ui/studio.css:1390` | body.reader-columns |
| `--plane-page` | `color-mix(in srgb, var(--paper) 70%, #000)` | `studio/ui/studio.css:1395` | theme dark |
| `--plane-rail` | `color-mix(in srgb, var(--paper) 85%, #000)` | `studio/ui/studio.css:1396` | theme dark |
| `--plane-frame` | `var(--paper)` | `studio/ui/studio.css:1397` | theme dark |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--serif` | `"Liberation Serif", "DejaVu Serif", "Hoefler Text", Georgia, "Times New Roman", Times, serif` | `studio/ui/studio.css:31` | root |
| `--sans` | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif` | `studio/ui/studio.css:32` | root |
| `--mono` | `"Liberation Mono", "DejaVu Sans Mono", Consolas, monospace` | `studio/ui/studio.css:33` | root |

### Layout and size

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--ctl-radius` | `0px` | `studio/ui/studio.css:26` | root |
| `--space` | `8px` | `studio/ui/studio.css:27` | root |
| `--gutter` | `48px` | `studio/ui/studio.css:28` | root |
| `--ctl` | `40px` | `studio/ui/studio.css:29` | root |
| `--drawer` | `520px` | `studio/ui/studio.css:35` | root |
| `--topbar` | `64px` | `studio/ui/studio.css:36` | root |
| `--drawer` | `100vw` | `studio/ui/studio.css:739` | media: (max-width: 720px) :root |
| `--topbar` | `54px` | `studio/ui/studio.css:739` | media: (max-width: 720px) :root |
| `--ctl` | `44px` | `studio/ui/studio.css:1065` | media: (pointer: coarse) :root |
| `--col-tasks` | `clamp(240px, 22vw, 312px)` | `studio/ui/studio.css:1383` | body.reader-columns |
| `--col-chat` | `clamp(320px, 28vw, 392px)` | `studio/ui/studio.css:1384` | body.reader-columns |

## Reader page — `integrations/pi/view/app.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--paper` | `#ffffff` | `integrations/pi/view/app.css:9` | root |
| `--ink` | `#0F2E3D` | `integrations/pi/view/app.css:10` | root |
| `--muted` | `rgba(15, 46, 61, .62)` | `integrations/pi/view/app.css:11` | root |
| `--hair` | `rgba(15, 46, 61, .18)` | `integrations/pi/view/app.css:12` | root |
| `--rule` | `rgba(15, 46, 61, .45)` | `integrations/pi/view/app.css:13` | root |
| `--accent` | `#004276` | `integrations/pi/view/app.css:14` | root |
| `--warm` | `#a67f59` | `integrations/pi/view/app.css:15` | root |
| `--pink` | `#DD4A68` | `integrations/pi/view/app.css:16` | root |
| `--mark` | `#b3d4fc` | `integrations/pi/view/app.css:17` | root |
| `--on-ink` | `#ffffff` | `integrations/pi/view/app.css:19` | root |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--serif` | `"Liberation Serif", "DejaVu Serif", "Hoefler Text", Georgia, "Times New Roman", Times, serif` | `integrations/pi/view/app.css:20` | root |
| `--sans` | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif` | `integrations/pi/view/app.css:21` | root |
| `--mono` | `"Liberation Mono", "DejaVu Sans Mono", Consolas, monospace` | `integrations/pi/view/app.css:22` | root |

### Layout and size

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--ctl` | `44px` | `integrations/pi/view/app.css:266` | media: (pointer: coarse) :root |

## Rich-piece kit — `integrations/pi/kit/kit.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--paper` | `#ffffff` | `integrations/pi/kit/kit.css:5` | root |
| `--ink` | `#0f172a` | `integrations/pi/kit/kit.css:5` | root |
| `--rule` | `#e2e8f0` | `integrations/pi/kit/kit.css:5` | root |
| `--cobalt` | `#2563eb` | `integrations/pi/kit/kit.css:5` | root |
| `--emerald` | `#059669` | `integrations/pi/kit/kit.css:5` | root |
| `--amber` | `#d97706` | `integrations/pi/kit/kit.css:5` | root |
| `--crimson` | `#dc2626` | `integrations/pi/kit/kit.css:5` | root |
| `--on-ink` | `#ffffff` | `integrations/pi/kit/kit.css:5` | root |
| `--k-ink` | `#E3EBEF` | `integrations/pi/kit/kit.css:265` | theme dark |
| `--k-slate` | `#AFC2CB` | `integrations/pi/kit/kit.css:265` | theme dark |
| `--k-slate2` | `#9BB0BA` | `integrations/pi/kit/kit.css:265` | theme dark |
| `--k-blue` | `#8FC0E0` | `integrations/pi/kit/kit.css:265` | theme dark |
| `--k-green` | `#7FCBAE` | `integrations/pi/kit/kit.css:265` | theme dark |
| `--k-amber` | `#E0B583` | `integrations/pi/kit/kit.css:265` | theme dark |
| `--k-red` | `#EE93A4` | `integrations/pi/kit/kit.css:265` | theme dark |
| `--paper` | `#ffffff` | `integrations/pi/kit/kit.css:295` | root |
| `--ink` | `#0F2E3D` | `integrations/pi/kit/kit.css:295` | root |
| `--muted` | `rgba(15, 46, 61, .62)` | `integrations/pi/kit/kit.css:295` | root |
| `--hair` | `rgba(15, 46, 61, .18)` | `integrations/pi/kit/kit.css:296` | root |
| `--rule-color` | `rgba(15, 46, 61, .45)` | `integrations/pi/kit/kit.css:296` | root |
| `--accent` | `#004276` | `integrations/pi/kit/kit.css:297` | root |
| `--warm` | `#a67f59` | `integrations/pi/kit/kit.css:297` | root |
| `--pink` | `#DD4A68` | `integrations/pi/kit/kit.css:297` | root |
| `--mark` | `#b3d4fc` | `integrations/pi/kit/kit.css:297` | root |
| `--paper` | `#0E1A20` | `integrations/pi/kit/kit.css:421` | theme dark |
| `--ink` | `#E3EBEF` | `integrations/pi/kit/kit.css:421` | theme dark |
| `--muted` | `rgba(227, 235, 239, .62)` | `integrations/pi/kit/kit.css:421` | theme dark |
| `--hair` | `rgba(227, 235, 239, .18)` | `integrations/pi/kit/kit.css:422` | theme dark |
| `--rule-color` | `rgba(227, 235, 239, .45)` | `integrations/pi/kit/kit.css:422` | theme dark |
| `--accent` | `#8FC0E0` | `integrations/pi/kit/kit.css:423` | theme dark |
| `--warm` | `#D3AE86` | `integrations/pi/kit/kit.css:423` | theme dark |
| `--pink` | `#EC93A8` | `integrations/pi/kit/kit.css:423` | theme dark |
| `--mark` | `#1E3B52` | `integrations/pi/kit/kit.css:423` | theme dark |
| `--rule` | `rgba(227, 235, 239, .16)` | `integrations/pi/kit/kit.css:424` | theme dark |
| `--cobalt` | `#8FBEE8` | `integrations/pi/kit/kit.css:425` | theme dark |
| `--emerald` | `#7FCBAE` | `integrations/pi/kit/kit.css:425` | theme dark |
| `--amber` | `#E0B583` | `integrations/pi/kit/kit.css:425` | theme dark |
| `--crimson` | `#EE93A4` | `integrations/pi/kit/kit.css:425` | theme dark |
| `--on-ink` | `#0E1A20` | `integrations/pi/kit/kit.css:426` | theme dark |
| `--paper` | `#000000` | `integrations/pi/kit/kit.css:429` | theme black |
| `--on-ink` | `#000000` | `integrations/pi/kit/kit.css:429` | theme black |
| `--pt-green` | `#1E6B4F` | `integrations/pi/kit/kit.css:527` | .lk-p |
| `--pt-green-bg` | `rgba(33,89,79,.11)` | `integrations/pi/kit/kit.css:527` | .lk-p |
| `--pt-green-line` | `rgba(33,89,79,.55)` | `integrations/pi/kit/kit.css:527` | .lk-p |
| `--pt-red` | `#B3304D` | `integrations/pi/kit/kit.css:528` | .lk-p |
| `--pt-red-bg` | `rgba(204,64,92,.09)` | `integrations/pi/kit/kit.css:528` | .lk-p |
| `--pt-red-line` | `rgba(204,64,92,.6)` | `integrations/pi/kit/kit.css:528` | .lk-p |
| `--pt-amber` | `#7A5A1E` | `integrations/pi/kit/kit.css:529` | .lk-p |
| `--pt-amber-bg` | `rgba(166,127,89,.14)` | `integrations/pi/kit/kit.css:529` | .lk-p |
| `--pt-amber-line` | `rgba(138,107,63,.6)` | `integrations/pi/kit/kit.css:529` | .lk-p |
| `--pt-blue` | `#0B4F8A` | `integrations/pi/kit/kit.css:530` | .lk-p |
| `--pt-blue-bg` | `rgba(0,66,118,.09)` | `integrations/pi/kit/kit.css:530` | .lk-p |
| `--pt-blue-line` | `rgba(0,66,118,.5)` | `integrations/pi/kit/kit.css:530` | .lk-p |
| `--pt-slate` | `#3F5B69` | `integrations/pi/kit/kit.css:531` | .lk-p |
| `--pt-slate-bg` | `rgba(15,46,61,.06)` | `integrations/pi/kit/kit.css:531` | .lk-p |
| `--pt-slate-line` | `rgba(15,46,61,.28)` | `integrations/pi/kit/kit.css:531` | .lk-p |
| `--pt-card` | `rgba(15,46,61,.03)` | `integrations/pi/kit/kit.css:532` | .lk-p |
| `--pt-green` | `#7FCBAE` | `integrations/pi/kit/kit.css:541` | theme dark |
| `--pt-green-bg` | `rgba(127,203,174,.14)` | `integrations/pi/kit/kit.css:541` | theme dark |
| `--pt-green-line` | `rgba(127,203,174,.55)` | `integrations/pi/kit/kit.css:541` | theme dark |
| `--pt-red` | `#EE93A4` | `integrations/pi/kit/kit.css:542` | theme dark |
| `--pt-red-bg` | `rgba(238,147,164,.13)` | `integrations/pi/kit/kit.css:542` | theme dark |
| `--pt-red-line` | `rgba(238,147,164,.6)` | `integrations/pi/kit/kit.css:542` | theme dark |
| `--pt-amber` | `#E0B583` | `integrations/pi/kit/kit.css:543` | theme dark |
| `--pt-amber-bg` | `rgba(224,181,131,.14)` | `integrations/pi/kit/kit.css:543` | theme dark |
| `--pt-amber-line` | `rgba(224,181,131,.55)` | `integrations/pi/kit/kit.css:543` | theme dark |
| `--pt-blue` | `#8FC0E0` | `integrations/pi/kit/kit.css:544` | theme dark |
| `--pt-blue-bg` | `rgba(143,192,224,.14)` | `integrations/pi/kit/kit.css:544` | theme dark |
| `--pt-blue-line` | `rgba(143,192,224,.55)` | `integrations/pi/kit/kit.css:544` | theme dark |
| `--pt-slate` | `#AFC2CB` | `integrations/pi/kit/kit.css:545` | theme dark |
| `--pt-slate-bg` | `rgba(227,235,239,.08)` | `integrations/pi/kit/kit.css:545` | theme dark |
| `--pt-slate-line` | `rgba(227,235,239,.28)` | `integrations/pi/kit/kit.css:545` | theme dark |
| `--pt-card` | `rgba(227,235,239,.04)` | `integrations/pi/kit/kit.css:546` | theme dark |
| `--c` | `var(--pt-green)` | `integrations/pi/kit/kit.css:548` | .lk-p [data-tone="green"] |
| `--bg` | `var(--pt-green-bg)` | `integrations/pi/kit/kit.css:548` | .lk-p [data-tone="green"] |
| `--line` | `var(--pt-green-line)` | `integrations/pi/kit/kit.css:548` | .lk-p [data-tone="green"] |
| `--c` | `var(--pt-red)` | `integrations/pi/kit/kit.css:549` | .lk-p [data-tone="red"] |
| `--bg` | `var(--pt-red-bg)` | `integrations/pi/kit/kit.css:549` | .lk-p [data-tone="red"] |
| `--line` | `var(--pt-red-line)` | `integrations/pi/kit/kit.css:549` | .lk-p [data-tone="red"] |
| `--c` | `var(--pt-amber)` | `integrations/pi/kit/kit.css:550` | .lk-p [data-tone="amber"] |
| `--bg` | `var(--pt-amber-bg)` | `integrations/pi/kit/kit.css:550` | .lk-p [data-tone="amber"] |
| `--line` | `var(--pt-amber-line)` | `integrations/pi/kit/kit.css:550` | .lk-p [data-tone="amber"] |
| `--c` | `var(--pt-blue)` | `integrations/pi/kit/kit.css:551` | .lk-p [data-tone="blue"] |
| `--bg` | `var(--pt-blue-bg)` | `integrations/pi/kit/kit.css:551` | .lk-p [data-tone="blue"] |
| `--line` | `var(--pt-blue-line)` | `integrations/pi/kit/kit.css:551` | .lk-p [data-tone="blue"] |
| `--c` | `var(--pt-slate)` | `integrations/pi/kit/kit.css:552` | .lk-p [data-tone="slate"] |
| `--bg` | `var(--pt-slate-bg)` | `integrations/pi/kit/kit.css:552` | .lk-p [data-tone="slate"] |
| `--line` | `var(--pt-slate-line)` | `integrations/pi/kit/kit.css:552` | .lk-p [data-tone="slate"] |
| `--line` | `var(--pt-slate)` | `integrations/pi/kit/kit.css:595` | .lk-mgroup[data-state="invalid"] .lk-mcells |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--serif` | `"Liberation Serif", "DejaVu Serif", "Hoefler Text", Georgia, "Times New Roman", Times, serif` | `integrations/pi/kit/kit.css:298` | root |
| `--sans` | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif` | `integrations/pi/kit/kit.css:299` | root |
| `--mono` | `"Liberation Mono", "DejaVu Sans Mono", Consolas, monospace` | `integrations/pi/kit/kit.css:300` | root |

### Layout and size

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--xlogcols` | `2em minmax(0,1fr) minmax(0,1fr) 6.5em` | `integrations/pi/kit/kit.css:776` | .lk-xlog |
| `--xlogcols` | `2.4em minmax(0,1.1fr) minmax(0,1.1fr) 6.5em minmax(0,2.4fr)` | `integrations/pi/kit/kit.css:794` | .lk-xlog |
| `--ctl` | `44px` | `integrations/pi/kit/kit.css:839` | media: (pointer: coarse) :root |

## Stage piece — `integrations/pi/kit/stage.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-stage-stage` | `#e6e9e2` | `integrations/pi/kit/stage.css:9` | lk-stage |
| `--lk-stage-stage-2` | `#f5f2ea` | `integrations/pi/kit/stage.css:10` | lk-stage |
| `--lk-stage-tile` | `rgba(0, 66, 118, .035)` | `integrations/pi/kit/stage.css:11` | lk-stage |
| `--lk-stage-tile-line` | `rgba(15, 46, 61, .16)` | `integrations/pi/kit/stage.css:12` | lk-stage |
| `--lk-stage-pill` | `#05080c` | `integrations/pi/kit/stage.css:13` | lk-stage |
| `--lk-stage-tag-ink` | `#f2f7ff` | `integrations/pi/kit/stage.css:14` | lk-stage |
| `--lk-stage-lane-ink` | `rgba(13, 26, 40, .58)` | `integrations/pi/kit/stage.css:15` | lk-stage |
| `--lk-stage-good` | `#21594F` | `integrations/pi/kit/stage.css:16` | lk-stage |
| `--lk-stage-warn` | `#8A6B3F` | `integrations/pi/kit/stage.css:17` | lk-stage |
| `--lk-stage-bad` | `#DD4A68` | `integrations/pi/kit/stage.css:18` | lk-stage |
| `--lk-stage-info` | `#004276` | `integrations/pi/kit/stage.css:19` | lk-stage |
| `--lk-stage-neutral` | `var(--muted)` | `integrations/pi/kit/stage.css:20` | lk-stage |
| `--lk-stage-stage` | `#122a33` | `integrations/pi/kit/stage.css:34` | theme dark |
| `--lk-stage-stage-2` | `#0b1c24` | `integrations/pi/kit/stage.css:35` | theme dark |
| `--lk-stage-tile` | `rgba(180, 212, 232, .045)` | `integrations/pi/kit/stage.css:36` | theme dark |
| `--lk-stage-tile-line` | `rgba(200, 225, 235, .15)` | `integrations/pi/kit/stage.css:37` | theme dark |
| `--lk-stage-pill` | `#000204` | `integrations/pi/kit/stage.css:38` | theme dark |
| `--lk-stage-tag-ink` | `#f2f8fb` | `integrations/pi/kit/stage.css:39` | theme dark |
| `--lk-stage-lane-ink` | `rgba(227, 235, 239, .5)` | `integrations/pi/kit/stage.css:40` | theme dark |
| `--lk-stage-good` | `#7FCBAE` | `integrations/pi/kit/stage.css:41` | theme dark |
| `--lk-stage-warn` | `#E0B583` | `integrations/pi/kit/stage.css:42` | theme dark |
| `--lk-stage-bad` | `#EE93A4` | `integrations/pi/kit/stage.css:43` | theme dark |
| `--lk-stage-info` | `#8FC0E0` | `integrations/pi/kit/stage.css:44` | theme dark |
| `--lk-stage-stage` | `#111111` | `integrations/pi/kit/stage.css:50` | theme black |
| `--lk-stage-stage-2` | `#0A0A0A` | `integrations/pi/kit/stage.css:51` | theme black |
| `--lk-stage-tile` | `rgba(235, 235, 235, .045)` | `integrations/pi/kit/stage.css:52` | theme black |
| `--lk-stage-tile-line` | `rgba(235, 235, 235, .15)` | `integrations/pi/kit/stage.css:53` | theme black |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--sans` | `"Atkinson Hyperlegible", "DejaVu Sans", Arial, sans-serif` | `integrations/pi/kit/stage.css:6` | lk-stage |
| `--serif` | `var(--sans)` | `integrations/pi/kit/stage.css:7` | lk-stage |

### Motion

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-stage-ease` | `cubic-bezier(.2, .8, .2, 1)` | `integrations/pi/kit/stage.css:8` | lk-stage |

## Lanes piece — `integrations/pi/kit/lanes.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ln-paper` | `#ffffff` | `integrations/pi/kit/lanes.css:5` | lk-lanes |
| `--lk-ln-ink` | `#0f2e3d` | `integrations/pi/kit/lanes.css:6` | lk-lanes |
| `--lk-ln-muted` | `rgba(15, 46, 61, .62)` | `integrations/pi/kit/lanes.css:7` | lk-lanes |
| `--lk-ln-hair` | `rgba(15, 46, 61, .18)` | `integrations/pi/kit/lanes.css:8` | lk-lanes |
| `--lk-ln-accent` | `#004276` | `integrations/pi/kit/lanes.css:9` | lk-lanes |
| `--lk-ln-surface` | `#f6f9fb` | `integrations/pi/kit/lanes.css:10` | lk-lanes |
| `--lk-ln-panel` | `#ffffff` | `integrations/pi/kit/lanes.css:11` | lk-lanes |
| `--lk-ln-stage` | `#eef4f8` | `integrations/pi/kit/lanes.css:12` | lk-lanes |
| `--lk-ln-warm` | `#a15c00` | `integrations/pi/kit/lanes.css:13` | lk-lanes |
| `--lk-ln-good` | `#0d7452` | `integrations/pi/kit/lanes.css:14` | lk-lanes |
| `--lk-ln-bad` | `#b3263b` | `integrations/pi/kit/lanes.css:15` | lk-lanes |
| `--lk-ln-info` | `#165d94` | `integrations/pi/kit/lanes.css:16` | lk-lanes |
| `--lk-ln-focus-look` | `#004276` | `integrations/pi/kit/lanes.css:17` | lk-lanes |
| `--lk-ln-focus-keep` | `#21594f` | `integrations/pi/kit/lanes.css:18` | lk-lanes |
| `--lk-ln-focus-wrong` | `#dd4a68` | `integrations/pi/kit/lanes.css:19` | lk-lanes |
| `--lk-ln-paper` | `#0e1a20` | `integrations/pi/kit/lanes.css:39` | theme dark |
| `--lk-ln-ink` | `#e3ebef` | `integrations/pi/kit/lanes.css:40` | theme dark |
| `--lk-ln-muted` | `rgba(227, 235, 239, .66)` | `integrations/pi/kit/lanes.css:41` | theme dark |
| `--lk-ln-hair` | `rgba(227, 235, 239, .2)` | `integrations/pi/kit/lanes.css:42` | theme dark |
| `--lk-ln-accent` | `#8fc0e0` | `integrations/pi/kit/lanes.css:43` | theme dark |
| `--lk-ln-surface` | `#0b202c` | `integrations/pi/kit/lanes.css:44` | theme dark |
| `--lk-ln-panel` | `#123647` | `integrations/pi/kit/lanes.css:45` | theme dark |
| `--lk-ln-stage` | `#102b39` | `integrations/pi/kit/lanes.css:46` | theme dark |
| `--lk-ln-warm` | `#e0b583` | `integrations/pi/kit/lanes.css:47` | theme dark |
| `--lk-ln-good` | `#7fcbae` | `integrations/pi/kit/lanes.css:48` | theme dark |
| `--lk-ln-bad` | `#ee93a4` | `integrations/pi/kit/lanes.css:49` | theme dark |
| `--lk-ln-info` | `#8fc0e0` | `integrations/pi/kit/lanes.css:50` | theme dark |
| `--lk-ln-focus-look` | `#8fc0e0` | `integrations/pi/kit/lanes.css:51` | theme dark |
| `--lk-ln-focus-keep` | `#7fcbae` | `integrations/pi/kit/lanes.css:52` | theme dark |
| `--lk-ln-focus-wrong` | `#ee93a4` | `integrations/pi/kit/lanes.css:53` | theme dark |
| `--lk-ln-paper` | `#000000` | `integrations/pi/kit/lanes.css:59` | theme black |
| `--lk-ln-surface` | `#0A0A0A` | `integrations/pi/kit/lanes.css:60` | theme black |
| `--lk-ln-panel` | `#121212` | `integrations/pi/kit/lanes.css:61` | theme black |
| `--lk-ln-stage` | `#141414` | `integrations/pi/kit/lanes.css:62` | theme black |
| `--lk-ln-hair` | `rgba(235, 235, 235, .2)` | `integrations/pi/kit/lanes.css:63` | theme black |
| `--lk-ln-focus` | `var(--lk-ln-focus-look)` | `integrations/pi/kit/lanes.css:187` | .lk-ln-focus-look |
| `--lk-ln-focus` | `var(--lk-ln-focus-keep)` | `integrations/pi/kit/lanes.css:188` | .lk-ln-focus-keep |
| `--lk-ln-focus` | `var(--lk-ln-focus-wrong)` | `integrations/pi/kit/lanes.css:189` | .lk-ln-focus-wrong |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ln-sans` | `"Atkinson Hyperlegible", "DejaVu Sans", Arial, sans-serif` | `integrations/pi/kit/lanes.css:20` | lk-lanes |
| `--lk-ln-mono` | `"Liberation Mono", "DejaVu Sans Mono", Consolas, monospace` | `integrations/pi/kit/lanes.css:21` | lk-lanes |

### Layout and size

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ln-lane-w` | `128px` | `integrations/pi/kit/lanes.css:23` | lk-lanes |
| `--lk-ln-lane-h` | `72px` | `integrations/pi/kit/lanes.css:24` | lk-lanes |
| `--lk-ln-res-h` | `62px` | `integrations/pi/kit/lanes.css:25` | lk-lanes |
| `--lk-ln-lane-w` | `96px` | `integrations/pi/kit/lanes.css:337` | media: (max-width: 700px) lk-lanes |

### Motion

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ln-ease` | `cubic-bezier(.2, .8, .2, 1)` | `integrations/pi/kit/lanes.css:22` | lk-lanes |

## Code-step piece — `integrations/pi/kit/codestep.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-cs-paper` | `#ffffff` | `integrations/pi/kit/codestep.css:5` | lk-codestep |
| `--lk-cs-ink` | `#0F2E3D` | `integrations/pi/kit/codestep.css:6` | lk-codestep |
| `--lk-cs-muted` | `rgba(15, 46, 61, .62)` | `integrations/pi/kit/codestep.css:7` | lk-codestep |
| `--lk-cs-hair` | `rgba(15, 46, 61, .18)` | `integrations/pi/kit/codestep.css:8` | lk-codestep |
| `--lk-cs-accent` | `#004276` | `integrations/pi/kit/codestep.css:9` | lk-codestep |
| `--lk-cs-warm` | `#a67f59` | `integrations/pi/kit/codestep.css:10` | lk-codestep |
| `--lk-cs-surface` | `#f6f9fb` | `integrations/pi/kit/codestep.css:11` | lk-codestep |
| `--lk-cs-panel` | `#ffffff` | `integrations/pi/kit/codestep.css:12` | lk-codestep |
| `--lk-cs-panel-2` | `#f0f6fa` | `integrations/pi/kit/codestep.css:13` | lk-codestep |
| `--lk-cs-rail` | `#3F5B69` | `integrations/pi/kit/codestep.css:14` | lk-codestep |
| `--lk-cs-good` | `#21594F` | `integrations/pi/kit/codestep.css:15` | lk-codestep |
| `--lk-cs-bad` | `#DD4A68` | `integrations/pi/kit/codestep.css:16` | lk-codestep |
| `--lk-cs-warn` | `#8A6B3F` | `integrations/pi/kit/codestep.css:17` | lk-codestep |
| `--lk-cs-info` | `#004276` | `integrations/pi/kit/codestep.css:18` | lk-codestep |
| `--lk-cs-blue` | `#004276` | `integrations/pi/kit/codestep.css:19` | lk-codestep |
| `--lk-cs-green` | `#21594F` | `integrations/pi/kit/codestep.css:20` | lk-codestep |
| `--lk-cs-red` | `#DD4A68` | `integrations/pi/kit/codestep.css:21` | lk-codestep |
| `--lk-cs-paper` | `#0E1A20` | `integrations/pi/kit/codestep.css:37` | theme dark |
| `--lk-cs-ink` | `#E3EBEF` | `integrations/pi/kit/codestep.css:38` | theme dark |
| `--lk-cs-muted` | `rgba(227, 235, 239, .62)` | `integrations/pi/kit/codestep.css:39` | theme dark |
| `--lk-cs-hair` | `rgba(227, 235, 239, .18)` | `integrations/pi/kit/codestep.css:40` | theme dark |
| `--lk-cs-accent` | `#8FC0E0` | `integrations/pi/kit/codestep.css:41` | theme dark |
| `--lk-cs-warm` | `#D3AE86` | `integrations/pi/kit/codestep.css:42` | theme dark |
| `--lk-cs-surface` | `#0B202C` | `integrations/pi/kit/codestep.css:43` | theme dark |
| `--lk-cs-panel` | `#123647` | `integrations/pi/kit/codestep.css:44` | theme dark |
| `--lk-cs-panel-2` | `#0F2E3D` | `integrations/pi/kit/codestep.css:45` | theme dark |
| `--lk-cs-rail` | `#A6C6D8` | `integrations/pi/kit/codestep.css:46` | theme dark |
| `--lk-cs-good` | `#7FCBAE` | `integrations/pi/kit/codestep.css:47` | theme dark |
| `--lk-cs-bad` | `#EC93A8` | `integrations/pi/kit/codestep.css:48` | theme dark |
| `--lk-cs-warn` | `#D3AE86` | `integrations/pi/kit/codestep.css:49` | theme dark |
| `--lk-cs-info` | `#8FC0E0` | `integrations/pi/kit/codestep.css:50` | theme dark |
| `--lk-cs-blue` | `#8FC0E0` | `integrations/pi/kit/codestep.css:51` | theme dark |
| `--lk-cs-green` | `#7FCBAE` | `integrations/pi/kit/codestep.css:52` | theme dark |
| `--lk-cs-red` | `#EC93A8` | `integrations/pi/kit/codestep.css:53` | theme dark |
| `--lk-cs-paper` | `#000000` | `integrations/pi/kit/codestep.css:59` | theme black |
| `--lk-cs-surface` | `#0A0A0A` | `integrations/pi/kit/codestep.css:60` | theme black |
| `--lk-cs-panel` | `#121212` | `integrations/pi/kit/codestep.css:61` | theme black |
| `--lk-cs-panel-2` | `#171717` | `integrations/pi/kit/codestep.css:62` | theme black |
| `--lk-cs-hair` | `rgba(235, 235, 235, .18)` | `integrations/pi/kit/codestep.css:63` | theme black |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-cs-sans` | `"Atkinson Hyperlegible", "DejaVu Sans", Arial, sans-serif` | `integrations/pi/kit/codestep.css:22` | lk-codestep |
| `--lk-cs-mono` | `"Liberation Mono", "DejaVu Sans Mono", Consolas, monospace` | `integrations/pi/kit/codestep.css:23` | lk-codestep |

### Motion

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-cs-ease` | `cubic-bezier(.2, .8, .2, 1)` | `integrations/pi/kit/codestep.css:4` | lk-codestep |

### Shadows

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-cs-shadow` | `0 18px 44px rgba(15, 46, 61, .10)` | `integrations/pi/kit/codestep.css:24` | lk-codestep |
| `--lk-cs-shadow` | `0 18px 44px rgba(0, 0, 0, .28)` | `integrations/pi/kit/codestep.css:54` | theme dark |

## Table-step piece — `integrations/pi/kit/tablestep.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ts-paper` | `#ffffff` | `integrations/pi/kit/tablestep.css:5` | lk-tablestep |
| `--lk-ts-ink` | `#0F2E3D` | `integrations/pi/kit/tablestep.css:6` | lk-tablestep |
| `--lk-ts-muted` | `rgba(15, 46, 61, .62)` | `integrations/pi/kit/tablestep.css:7` | lk-tablestep |
| `--lk-ts-hair` | `rgba(15, 46, 61, .18)` | `integrations/pi/kit/tablestep.css:8` | lk-tablestep |
| `--lk-ts-accent` | `#004276` | `integrations/pi/kit/tablestep.css:9` | lk-tablestep |
| `--lk-ts-warm` | `#a67f59` | `integrations/pi/kit/tablestep.css:10` | lk-tablestep |
| `--lk-ts-surface` | `#f6f9fb` | `integrations/pi/kit/tablestep.css:11` | lk-tablestep |
| `--lk-ts-panel` | `#ffffff` | `integrations/pi/kit/tablestep.css:12` | lk-tablestep |
| `--lk-ts-panel-2` | `#f0f6fa` | `integrations/pi/kit/tablestep.css:13` | lk-tablestep |
| `--lk-ts-rail` | `#3F5B69` | `integrations/pi/kit/tablestep.css:14` | lk-tablestep |
| `--lk-ts-good` | `#21594F` | `integrations/pi/kit/tablestep.css:15` | lk-tablestep |
| `--lk-ts-bad` | `#DD4A68` | `integrations/pi/kit/tablestep.css:16` | lk-tablestep |
| `--lk-ts-warn` | `#8A6B3F` | `integrations/pi/kit/tablestep.css:17` | lk-tablestep |
| `--lk-ts-blue` | `#004276` | `integrations/pi/kit/tablestep.css:18` | lk-tablestep |
| `--lk-ts-green` | `#21594F` | `integrations/pi/kit/tablestep.css:19` | lk-tablestep |
| `--lk-ts-red` | `#DD4A68` | `integrations/pi/kit/tablestep.css:20` | lk-tablestep |
| `--lk-ts-pair-0` | `#004276` | `integrations/pi/kit/tablestep.css:24` | lk-tablestep |
| `--lk-ts-pair-1` | `#8A6B3F` | `integrations/pi/kit/tablestep.css:25` | lk-tablestep |
| `--lk-ts-pair-2` | `#21594F` | `integrations/pi/kit/tablestep.css:26` | lk-tablestep |
| `--lk-ts-pair-3` | `#DD4A68` | `integrations/pi/kit/tablestep.css:27` | lk-tablestep |
| `--lk-ts-pair-4` | `#6B5CA5` | `integrations/pi/kit/tablestep.css:28` | lk-tablestep |
| `--lk-ts-paper` | `#0E1A20` | `integrations/pi/kit/tablestep.css:42` | theme dark |
| `--lk-ts-ink` | `#E3EBEF` | `integrations/pi/kit/tablestep.css:43` | theme dark |
| `--lk-ts-muted` | `rgba(227, 235, 239, .62)` | `integrations/pi/kit/tablestep.css:44` | theme dark |
| `--lk-ts-hair` | `rgba(227, 235, 239, .18)` | `integrations/pi/kit/tablestep.css:45` | theme dark |
| `--lk-ts-accent` | `#8FC0E0` | `integrations/pi/kit/tablestep.css:46` | theme dark |
| `--lk-ts-warm` | `#D3AE86` | `integrations/pi/kit/tablestep.css:47` | theme dark |
| `--lk-ts-surface` | `#0B202C` | `integrations/pi/kit/tablestep.css:48` | theme dark |
| `--lk-ts-panel` | `#123647` | `integrations/pi/kit/tablestep.css:49` | theme dark |
| `--lk-ts-panel-2` | `#0F2E3D` | `integrations/pi/kit/tablestep.css:50` | theme dark |
| `--lk-ts-rail` | `#A6C6D8` | `integrations/pi/kit/tablestep.css:51` | theme dark |
| `--lk-ts-good` | `#7FCBAE` | `integrations/pi/kit/tablestep.css:52` | theme dark |
| `--lk-ts-bad` | `#EC93A8` | `integrations/pi/kit/tablestep.css:53` | theme dark |
| `--lk-ts-warn` | `#D3AE86` | `integrations/pi/kit/tablestep.css:54` | theme dark |
| `--lk-ts-blue` | `#8FC0E0` | `integrations/pi/kit/tablestep.css:55` | theme dark |
| `--lk-ts-green` | `#7FCBAE` | `integrations/pi/kit/tablestep.css:56` | theme dark |
| `--lk-ts-red` | `#EC93A8` | `integrations/pi/kit/tablestep.css:57` | theme dark |
| `--lk-ts-pair-0` | `#8FC0E0` | `integrations/pi/kit/tablestep.css:59` | theme dark |
| `--lk-ts-pair-1` | `#D3AE86` | `integrations/pi/kit/tablestep.css:60` | theme dark |
| `--lk-ts-pair-2` | `#7FCBAE` | `integrations/pi/kit/tablestep.css:61` | theme dark |
| `--lk-ts-pair-3` | `#EC93A8` | `integrations/pi/kit/tablestep.css:62` | theme dark |
| `--lk-ts-pair-4` | `#B7A6E8` | `integrations/pi/kit/tablestep.css:63` | theme dark |
| `--lk-ts-paper` | `#000000` | `integrations/pi/kit/tablestep.css:68` | theme black |
| `--lk-ts-surface` | `#0A0A0A` | `integrations/pi/kit/tablestep.css:69` | theme black |
| `--lk-ts-panel` | `#121212` | `integrations/pi/kit/tablestep.css:70` | theme black |
| `--lk-ts-panel-2` | `#171717` | `integrations/pi/kit/tablestep.css:71` | theme black |
| `--lk-ts-hair` | `rgba(235, 235, 235, .18)` | `integrations/pi/kit/tablestep.css:72` | theme black |
| `--pair-color` | `var(--lk-ts-pair-0)` | `integrations/pi/kit/tablestep.css:118` | .lk-ts-pair-0 |
| `--pair-color` | `var(--lk-ts-pair-1)` | `integrations/pi/kit/tablestep.css:119` | .lk-ts-pair-1 |
| `--pair-color` | `var(--lk-ts-pair-2)` | `integrations/pi/kit/tablestep.css:120` | .lk-ts-pair-2 |
| `--pair-color` | `var(--lk-ts-pair-3)` | `integrations/pi/kit/tablestep.css:121` | .lk-ts-pair-3 |
| `--pair-color` | `var(--lk-ts-pair-4)` | `integrations/pi/kit/tablestep.css:122` | .lk-ts-pair-4 |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ts-sans` | `"Atkinson Hyperlegible", "DejaVu Sans", Arial, sans-serif` | `integrations/pi/kit/tablestep.css:21` | lk-tablestep |
| `--lk-ts-mono` | `"Liberation Mono", "DejaVu Sans Mono", Consolas, monospace` | `integrations/pi/kit/tablestep.css:22` | lk-tablestep |

### Motion

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ts-ease` | `cubic-bezier(.2, .8, .2, 1)` | `integrations/pi/kit/tablestep.css:4` | lk-tablestep |

### Shadows

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-ts-shadow` | `0 18px 44px rgba(15, 46, 61, .10)` | `integrations/pi/kit/tablestep.css:23` | lk-tablestep |
| `--lk-ts-shadow` | `0 18px 44px rgba(0, 0, 0, .28)` | `integrations/pi/kit/tablestep.css:58` | theme dark |

## Guided-piece — `integrations/pi/kit/guided.css`

### Color

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-gd-paper` | `#FFFFFF` | `integrations/pi/kit/guided.css:5` | lk-guided |
| `--lk-gd-panel` | `#F7FAFB` | `integrations/pi/kit/guided.css:6` | lk-guided |
| `--lk-gd-ink` | `#0F2E3D` | `integrations/pi/kit/guided.css:7` | lk-guided |
| `--lk-gd-muted` | `#3F5B69` | `integrations/pi/kit/guided.css:8` | lk-guided |
| `--lk-gd-line` | `#D6E1E6` | `integrations/pi/kit/guided.css:9` | lk-guided |
| `--lk-gd-blue` | `#004276` | `integrations/pi/kit/guided.css:10` | lk-guided |
| `--lk-gd-green` | `#21594F` | `integrations/pi/kit/guided.css:11` | lk-guided |
| `--lk-gd-red` | `#DD4A68` | `integrations/pi/kit/guided.css:12` | lk-guided |
| `--lk-gd-wrong` | `#B3263B` | `integrations/pi/kit/guided.css:13` | lk-guided |
| `--lk-gd-bg-blue` | `#E9F1F4` | `integrations/pi/kit/guided.css:14` | lk-guided |
| `--lk-gd-bg-green` | `#E3EFEA` | `integrations/pi/kit/guided.css:15` | lk-guided |
| `--lk-gd-bg-red` | `#FBE6EC` | `integrations/pi/kit/guided.css:16` | lk-guided |
| `--lk-gd-paper` | `#0E1A20` | `integrations/pi/kit/guided.css:37` | theme dark |
| `--lk-gd-panel` | `#15252C` | `integrations/pi/kit/guided.css:38` | theme dark |
| `--lk-gd-ink` | `#E3EBEF` | `integrations/pi/kit/guided.css:39` | theme dark |
| `--lk-gd-muted` | `#AFC2CB` | `integrations/pi/kit/guided.css:40` | theme dark |
| `--lk-gd-line` | `#3A5059` | `integrations/pi/kit/guided.css:41` | theme dark |
| `--lk-gd-blue` | `#8FBEE8` | `integrations/pi/kit/guided.css:42` | theme dark |
| `--lk-gd-green` | `#7FCBAE` | `integrations/pi/kit/guided.css:43` | theme dark |
| `--lk-gd-red` | `#EE93A4` | `integrations/pi/kit/guided.css:44` | theme dark |
| `--lk-gd-wrong` | `#EE93A4` | `integrations/pi/kit/guided.css:45` | theme dark |
| `--lk-gd-bg-blue` | `#1E3B52` | `integrations/pi/kit/guided.css:46` | theme dark |
| `--lk-gd-bg-green` | `#1B3B34` | `integrations/pi/kit/guided.css:47` | theme dark |
| `--lk-gd-bg-red` | `#4A2231` | `integrations/pi/kit/guided.css:48` | theme dark |
| `--lk-gd-paper` | `#000000` | `integrations/pi/kit/guided.css:54` | theme black |
| `--lk-gd-panel` | `#111111` | `integrations/pi/kit/guided.css:55` | theme black |
| `--lk-gd-line` | `#333333` | `integrations/pi/kit/guided.css:56` | theme black |
| `--lk-gd-bg-blue` | `#16222A` | `integrations/pi/kit/guided.css:57` | theme black |
| `--lk-gd-bg-green` | `#14231E` | `integrations/pi/kit/guided.css:58` | theme black |
| `--lk-gd-bg-red` | `#2A161C` | `integrations/pi/kit/guided.css:59` | theme black |
| `--lk-gd-focus` | `var(--lk-gd-blue)` | `integrations/pi/kit/guided.css:115` | .lk-gd-tone-blue |
| `--lk-gd-focus-bg` | `var(--lk-gd-bg-blue)` | `integrations/pi/kit/guided.css:115` | .lk-gd-tone-blue |
| `--lk-gd-focus` | `var(--lk-gd-green)` | `integrations/pi/kit/guided.css:116` | .lk-gd-tone-green |
| `--lk-gd-focus-bg` | `var(--lk-gd-bg-green)` | `integrations/pi/kit/guided.css:116` | .lk-gd-tone-green |
| `--lk-gd-focus` | `var(--lk-gd-red)` | `integrations/pi/kit/guided.css:117` | .lk-gd-tone-red |
| `--lk-gd-focus-bg` | `var(--lk-gd-bg-red)` | `integrations/pi/kit/guided.css:117` | .lk-gd-tone-red |

### Type stacks

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-gd-sans` | `"Atkinson Hyperlegible", "DejaVu Sans", Arial, sans-serif` | `integrations/pi/kit/guided.css:18` | lk-guided |

### Motion

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-gd-ease` | `cubic-bezier(.2, .8, .2, 1)` | `integrations/pi/kit/guided.css:19` | lk-guided |

### Shadows

| Token | Value | Source | Declared in |
| --- | --- | --- | --- |
| `--lk-gd-shadow` | `0 8px 22px rgba(15, 46, 61, .08)` | `integrations/pi/kit/guided.css:17` | lk-guided |
| `--lk-gd-shadow` | `0 8px 22px rgba(0, 0, 0, .28)` | `integrations/pi/kit/guided.css:49` | theme dark |

## Type stacks in use

| Token | Stack | Declared at |
| --- | --- | --- |
| `--serif` | `"Liberation Serif", "DejaVu Serif", "Hoefler Text", Georgia, "Times New Roman", Times, serif` | `studio/ui/studio.css:31`, `integrations/pi/view/app.css:20`, `integrations/pi/kit/kit.css:298` |
| `--sans` | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif` | `studio/ui/studio.css:32`, `integrations/pi/view/app.css:21`, `integrations/pi/kit/kit.css:299` |
| `--mono` | `"Liberation Mono", "DejaVu Sans Mono", Consolas, monospace` | `studio/ui/studio.css:33`, `integrations/pi/view/app.css:22`, `integrations/pi/kit/kit.css:300`, `integrations/pi/kit/lanes.css:21`, `integrations/pi/kit/codestep.css:23`, `integrations/pi/kit/tablestep.css:22` |
| `--sans` | `"Atkinson Hyperlegible", "DejaVu Sans", Arial, sans-serif` | `integrations/pi/kit/stage.css:6`, `integrations/pi/kit/lanes.css:20`, `integrations/pi/kit/codestep.css:22`, `integrations/pi/kit/tablestep.css:21`, `integrations/pi/kit/guided.css:18` |
| `--serif` | `var(--sans)` | `integrations/pi/kit/stage.css:7` |

## Scale actually in use

Every value below is a literal: nothing here resolves through a token, and a shared step does not exist. The counts are the argument for the conflicts listed at the end.

| Property | Distinct values | Most common |
| --- | --- | --- |
| `font-size` | 92 | `.95rem` ×18, `12px` ×18, `14px` ×17, `1rem` ×15 |
| `padding` | 196 | `0` ×62, `14px 16px` ×14, `12px 14px` ×7, `24px` ×7 |
| `gap` | 53 | `10px` ×34, `8px` ×26, `12px` ×24, `6px` ×16 |
| `border-radius` | 19 | `0` ×33, `8px` ×27, `50%` ×21, `999px` ×14 |
| `border` | 8 | `0` ×70, `0 !important` ×3, `1px solid currentColor` ×3, `1px solid transparent` ×2 |
| `box-shadow` | 6 | `none` ×6, `8px 8px 0 rgba(15, 23, 42, .14)` ×2, `0 14px 38px rgba(15, 46, 61, .07)` ×2, `4px 4px 0 rgba(15, 23, 42, .12)` ×1 |
| `font-weight` | 3 | `700` ×123, `400` ×33, `600` ×25 |
| `letter-spacing` | 20 | `0` ×15, `normal` ×15, `.16em` ×11, `.12em` ×10 |
| `line-height` | 18 | `1.3` ×14, `1.5` ×13, `1.2` ×10, `1.6` ×9 |
| `min-height` | 31 | `0` ×16, `44px` ×10, `32px` ×3, `96px` ×2 |

## Conflicts

No resolution is invented here; these are disagreements in the sources as they stand. Each line names the files and lines that disagree, so a direction can resolve one explicitly.

1. **One product, six palettes.** Every rich-piece module declares the same roles privately: `--lk-cs-good` = `#21594F` (`integrations/pi/kit/codestep.css:15`), `--lk-ts-good` = `#21594F` (`integrations/pi/kit/tablestep.css:15`), `--lk-gd-green` = `#21594F` (`integrations/pi/kit/guided.css:11`), `--lk-stage-good` = `#21594F` (`integrations/pi/kit/stage.css:16`) all repeat the Studio's `--green` = `#21594F` (`studio/ui/studio.css:16`); lanes chooses another green: `--lk-ln-good` = `#0d7452` (`integrations/pi/kit/lanes.css:14`).
2. **Three reds for one failure.** `--red` = `#DD4A68` (`studio/ui/studio.css:20`), `--lk-ln-bad` = `#b3263b` (`integrations/pi/kit/lanes.css:15`) and, inside guided, both `--lk-gd-red` = `#DD4A68` (`integrations/pi/kit/guided.css:12`) and `--lk-gd-wrong` = `#B3263B` (`integrations/pi/kit/guided.css:13`) — two names for the same state in one stylesheet, with different values.
3. **Two ambers, two infos.** `--amber` = `#8A6B3F` (`studio/ui/studio.css:18`) against `--lk-ln-warm` = `#a15c00` (`integrations/pi/kit/lanes.css:13`); `--lk-ln-info` = `#165d94` (`integrations/pi/kit/lanes.css:16`) against the `#004276` every other module uses.
4. **Four night papers.** `--paper` = `#0D191F` (`studio/ui/studio.css:1104`) in the Studio, `--paper` = `#0E1A20` (`integrations/pi/kit/kit.css:421`) in the kit, `--lk-cs-panel` = `#123647` (`integrations/pi/kit/codestep.css:44`), `--lk-gd-panel` = `#15252C` (`integrations/pi/kit/guided.css:38`) and `--lk-ln-panel` = `#123647` (`integrations/pi/kit/lanes.css:45`) for the same panel role.
5. **Night ink disagrees.** `--ink` = `#E4EDF1` (`studio/ui/studio.css:1096`) in the Studio, `--ink` = `#E3EBEF` (`integrations/pi/kit/kit.css:421`) in the kit; the reader declares no night tokens at all (`integrations/pi/view/app.css:9-19` is its whole palette).
6. **The typeface changes inside the page.** The reader and the Studio draw in `--serif` = `"Liberation Serif", "DejaVu Serif", "Hoefler Text", Georgia, "Times New Roman", Times, serif` (`integrations/pi/view/app.css:20`), but every rich piece forces `--sans` = `"Atkinson Hyperlegible", "DejaVu Sans", Arial, sans-serif` (`integrations/pi/kit/stage.css:6`) and stage even re-points the serif at the sans: `--serif` = `var(--sans)` (`integrations/pi/kit/stage.css:7`). A note renders in one voice, the piece inside it in another.
7. **Radius has two answers at once.** The Studio declares `--ctl-radius` = `0px` (`studio/ui/studio.css:26`) and then forces `border-radius: 0 !important` on buttons, cards, chips, inputs and panels, while the same file still writes 27 `8px` and 14 `999px` radii and the kit legacy layer keeps `5px`/`6px`/`8px`.
8. **Shadows speak three languages.** The Studio uses hard offsets (`8px 8px 0`), codestep and tablestep a soft drop (`0 18px 44px`), guided a smaller one (`0 8px 22px`), and the paper skin forces `box-shadow: none !important`.
9. **Control height is three values.** `--ctl` = `40px` (`studio/ui/studio.css:29`) in the Studio, `--ctl` = `44px` (`integrations/pi/view/app.css:266`) in the reader, `--ctl` = `44px` (`integrations/pi/kit/kit.css:839`) in the kit, and the Studio raises its own to `44px` on a coarse pointer (`studio/ui/studio.css:1065`).
10. **One hairline, two rules.** The product draws `rgba(15, 46, 61, .18)` almost everywhere but guided declares `--lk-gd-line` = `#D6E1E6` (`integrations/pi/kit/guided.css:9`), a solid grey; guided's muted is a solid too: `--lk-gd-muted` = `#3F5B69` (`integrations/pi/kit/guided.css:8`).

## Two tokens are canonical, the rest are copies

Nothing in the sources says which name wins, so this document names the authority by declaration order and reach: `studio/ui/studio.css` defines the palette the whole product is drawn from (19 light tokens, 21 night), `integrations/pi/view/app.css` and `integrations/pi/kit/kit.css` repeat it under their own names, and the five `--lk-*` families repeat it again per module. A direction that resolves the conflicts above has to say which family survives; there is no existing answer to inherit.

## Parameters exposed by the board

`design/system.html` renders these as live controls, as issue #355 asked. Each endpoint is a value the sources already declare; none is a new token.

| Parameter | Range | Evidence |
| --- | --- | --- |
| Spacing step | `4`–`12px` | the gap counts: `10px` ×34, `8px` ×26, `12px` ×24, `6px` ×16 |
| Radius | `0`–`18px` | `0` ×33, `8px` ×27, `50%` ×21, `999px` ×14 |
| Control height | `34`–`48px` | `--ctl` 40 / 44 / 44 and the `34px` reader select |
| Type step | `1.20`–`1.33` | 20 → 26 → 34 → 48px across the three skins |

