# Proton Docs – A4 pages

An unofficial userscript that adds an A4-like paginated editing view to Proton Docs. Originally a personal customization, developed iteratively with Claude and ChatGPT.

## Features

- A4-proportioned pages with visible margins and gaps, using CSS.
- Page-by-page mouse-wheel scrolling with smooth animation.
- Clicking blank space below the last paragraph creates real empty paragraphs and moves the caret to the clicked area.
- Native Lexical insertion when accessible, with an optimized keyboard-insertion fallback.
- Uses Proton theme variables for colors, so it can also work with Catppuccin-based themes.
- Screen-only page styling; the diagnostic badge is hidden when printing.

## Install

1. Install Violentmonkey in Firefox.
2. Open [the latest userscript](./proton-docs-a4.user.js), choose **Raw**, and install it, or copy its contents into a new Violentmonkey script.
3. Reload a Proton Docs document.

Keep only one version of this A4 script enabled at a time. The separate [line-spacing userscript](https://github.com/Nekrux/Proton-Docs-Interlinea) can be enabled alongside it.

## Usage

- **Mouse wheel:** jump to the next or previous page.
- **Shift + mouse wheel:** normal scrolling.
- **Ctrl + mouse wheel:** browser zoom.
- **Click on a blank page below the text:** insert blank paragraphs up to that location.

## Important limitations

This is a visual approximation of paginated editing, not a native Proton Docs page-layout feature. The A4 view itself does not change the document's native print layout. Clicking blank space does add real empty paragraphs to the document, which may be saved by Proton. Undo grouping depends on which insertion mechanism is available.

The script relies on Proton Docs' editor DOM and, where available, private Lexical internals. Proton or Lexical updates may break it. Developed and used with Firefox and Violentmonkey; other browsers and extensions have not been comprehensively tested.

No external network calls or document-data collection are implemented in the script.

## Recovered version history

The repository's commits reproduce the available historical snapshots, from the original supplied v4.0 through v5.3. Two distinct snapshots bearing version 5.1 are preserved in development order. Commit dates are the dates of the GitHub import, not fabricated historical dates.

| Version | Notes |
| --- | --- |
| 4.0 | Original supplied A4 prototype, page-wheel scrolling and sequential paragraph insertion. |
| 5.0 | Faster paragraph-insertion and revised pagination. |
| 5.1 | Further optimization and smoother page navigation. |
| 5.1 (GPT revision) | Revised metadata and print-badge handling, with the original version number retained. |
| 5.2 | Stabilized pointer/scroll interactions and blank-page cursor placement. |
| 5.3 | Refined page positioning and scrolling; current version. |

Older snapshots are retained for historical reference, not recommended for installation.
