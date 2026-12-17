# Signature extractor

**Live site: [signature-extractor.vercel.app](https://signature-extractor.vercel.app)**

Lift a signature from a photo, then place it on any PDF or image and download the signed copy. Everything runs in the browser: no file is ever uploaded.

## Features

- **Extract from a photo.** Estimates the paper's brightness across the image (so shadows and uneven light don't matter), keeps only the ink, removes specks and trims to a transparent PNG. Drag across the photo to crop; tune sensitivity and speck removal with the sliders.
- **Draw or type** a signature instead, with speed-sensitive pen strokes or three handwriting styles.
- **Ink colour:** as photographed, black, blue or any custom colour.
- **Sign documents:** open a PDF (any number of pages) or one or more images. Click a saved signature to place it, or drag it onto a page. Move, resize with the corner handle, delete, and undo/redo. Add today's date or any text.
- **Keyboard:** arrow keys move the selected item (Shift for bigger steps), `+`/`-` resize, Delete removes, Ctrl+Z / Ctrl+Shift+Z undo and redo.
- **Export:** PDFs stay real PDFs with selectable text (the signature is stamped in with pdf-lib, and rotated pages are handled). Images export as a PDF, or the page in view as a PNG.
- Optionally keep saved signatures in this browser (off by default).

## Run locally

It's a static site with no build step. Serve the folder with any static server:

```sh
npx serve .
```

Then open the printed URL. PDF.js and pdf-lib load from cdnjs only when needed.

## Stack

Plain HTML, CSS and JavaScript · [PDF.js](https://mozilla.github.io/pdf.js/) 3.11 for rendering · [pdf-lib](https://pdf-lib.js.org/) 1.17 for writing PDFs · deployed on Vercel.
