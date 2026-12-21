# Signature extractor

**Live site: [signature-extractor.vercel.app](https://signature-extractor.vercel.app)**

Lift a signature from a photo, then sign PDFs and images with it. Documents are opened, signed and saved in the browser: they are never uploaded.

## Features

**Make a signature**

- **From a photo.** Estimates the paper's brightness across the image (so shadows and uneven light don't matter), keeps only the ink, removes specks and trims to a transparent PNG. See-through images and light ink on a dark background work too. Crop by dragging, turn sideways photos, and level a sloping signature with Straighten or the Tilt slider.
- **Draw or type** it, with speed-sensitive pen strokes or three handwriting styles, in any ink colour.
- **With your phone.** Scan a QR code, sign with a finger (or photograph a signature), and it appears on the computer.

**Sign documents**

- **Finds where to sign.** Looks for labels such as "Signature", "By:", "Initials" and "Date" and the lines that belong to them, then offers a button on each one. "Next place to sign" steps through them.
- **Fills forms.** Text boxes, checkboxes, choices and lists in a PDF can be answered on the page, and optionally locked in the download. Ticks and crosses cover forms without real fields.
- **All pages.** Put initials or a signature in the same spot on every page, and update them all after moving one.
- **Several files.** Use the open document as a pattern, sign a batch of PDFs or images the same way, and download a zip.
- **Move, resize, turn, duplicate, undo.** Page thumbnails show which pages are signed and which still need it.
- **Export.** PDFs stay real PDFs with selectable text, whatever their page rotation or crop. Images export as a PDF or PNG.

**Works offline** after the first visit, and can be installed as an app. Only the phone link needs the internet.

### Keyboard

With a placed item selected: arrow keys move it (Shift for bigger steps), `+` / `-` resize, `[` / `]` turn (Shift for 15°), Delete removes. Ctrl+Z and Ctrl+Shift+Z undo and redo.

## Good to know

- This adds a *picture* of a signature. It is not a certificate-based digital signature: it doesn't prove who signed or show later changes.
- Locked (encrypted) PDFs can't be signed. Adding anything to a PDF that already has a digital signature makes that signature show as invalid, and the app warns about it.
- Scanned pages have no text to search, so signatures are placed by hand there. Labels are recognised mainly in English, plus a few words in Filipino, Spanish, Portuguese and German.

## Privacy

Saved signatures stay in the open tab unless "Keep saved signatures in this browser" is ticked. Nothing is tracked.

The phone link is the one feature that uses a service. The public [PeerJS](https://peerjs.com) server introduces the two browsers, which then connect directly or, if a network blocks that, through a relay. The signature is encrypted on the phone with a one-time key carried only in the QR code, so neither the server nor a relay can read it.

## Run locally

It's a static site with no build step. Serve the folder with any static server:

```sh
npx serve .
```

## Files

| File | What it does |
|---|---|
| `index.html`, `styles.css`, `app.js` | The main page |
| `detect.js` | Finds places to sign |
| `ink.js` | Pen rendering and message encryption, shared with the phone page |
| `phone.html`, `phone.css`, `phone.js` | The page the QR code opens |
| `sw.js`, `manifest.webmanifest` | Offline use and installing |
| `vendor/`, `fonts/`, `icons/` | Pinned libraries and fonts, kept here so the app works offline |

When a file in `vendor/`, `fonts/` or `icons/` changes, raise the number in `CACHE` at the top of `sw.js`.

## Built with

Plain HTML, CSS and JavaScript. [PDF.js](https://mozilla.github.io/pdf.js/) 3.11 (Apache 2.0), [pdf-lib](https://pdf-lib.js.org/) 1.17 (MIT), [JSZip](https://stuk.github.io/jszip/) 3.10 (MIT), [PeerJS](https://peerjs.com) 1.5 (MIT), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0 (MIT). Fonts: Inter, Space Grotesk, Herr Von Muellerhoff and Mrs Saint Delafield (SIL OFL 1.1), Homemade Apple (Apache 2.0). Hosted on Vercel.
