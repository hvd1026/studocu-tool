# ⚡ Studocu & Scribd Downloader

A Chrome extension (Manifest V3) for saving Studocu and Scribd documents directly to PDF. The standalone DevTools snippet is for Studocu only and still uses the print dialog.

> [!NOTE]
> This entire project was **vibe-coded** using **Antigravity**, the powerful agentic AI coding assistant developed by the Google DeepMind team. Just guiding the vibe! 🚀

---

## ✨ Features

- 💧 **Watermark Remover:** Clears the Studocu `sd_docs` cookie or hides separate Scribd watermark overlays.
- 📄 **High-Quality PDF Export:** Fetches original HTML pages, full background images, and fonts from the reader for export.
- 📐 **Dynamic Scaling:** Computes precise aspect ratios and natural page dimensions on-the-fly to guarantee perfect PDF printing layouts.
- 🎨 **Premium UI/UX:** Built with a modern popup design featuring dynamic loading animations, responsive statuses, automatic theme synchronization, and manually toggleable Dark/Light modes.
- 💻 **Console Snippet Alternative:** Includes `devtools_snippet.js` for advanced users who prefer executing directly in browser DevTools without installing an extension.

---

## 🌐 Supported Domains

Supported sites include
- `scribd.com` (document reader, including localized subdomains)
- `studocu.com`
- `studocu.vn`
- `studocu.id`
- `studeersnel.nl`

---

## 🚀 Installation

### Option A: Install as a Chrome Extension (Recommended)

1. **Clone or Download** this repository to your local machine.
2. Open Google Chrome (or any Chromium-based browser like Brave, Edge, Opera).
3. Go to the Extensions page by typing `chrome://extensions/` in the URL bar.
4. Enable **Developer mode** using the toggle switch in the top-right corner.
5. Click the **Load unpacked** button in the top-left corner.
6. Select the folder containing the project files (where `manifest.json` is located).

### Option B: Use the DevTools Snippet

If you don't wish to install the extension, you can use the standalone snippet:
1. Open the document page on Studocu.
2. Open browser Developer Tools (`F12` or `Ctrl+Shift+I` / `Cmd+Opt+I`).
3. Switch to the **Console** tab.
4. Copy the entire contents of `devtools_snippet.js` and paste it into the console.
5. Press `Enter` to run.

---

## 🛠️ How to Use

### Download a PDF

1. Open a document you have permission to save and wait for the reader to load.
2. Open the extension, set **Delay between pages** if needed and select **Download PDF**. Keep the popup open until the download starts.
3. The progress bar shows pages prepared, percent complete and average pages per second. At 100% Chrome still needs to generate the PDF.
4. Find the PDF in your browser downloads. Chrome may ask for a destination depending on your download settings.

The extension uses the Manifest V3 `debugger` permission to call Chrome’s `Page.printToPDF` on the document tab. Chrome can show a debugging banner while exporting. The extension reads the PDF in chunks and detaches in a cleanup step. If another debugger is attached, close it and retry. The extension does not send the PDF to an external conversion service.

### Remove watermark

- **Studocu** clears the `sd_docs` cookie when present, reloads the tab and waits for the same document. Separate watermark overlays are also hidden when there is no cookie. If a page request fails or the prepared sheet has no text or non-placeholder image in its bounds, the extension scrolls to that page in the reader and tries to use the displayed copy, then restores your scroll position. Pages unavailable in the reader may still fail. Download PDF also does this automatically.
- **Scribd** hides recognized watermark overlays in the reader until reload. The PDF exporter removes these overlays from its copy automatically. Marks embedded in image pixels remain.

The Scribd integration combines embedded pages with pages from the document CDN using the discovery and print scaling approach from [PerfectDraft/studocu-downloader](https://github.com/PerfectDraft/studocu-downloader/tree/05f218b). If a page is unavailable, check document access and reload the reader.

### Tests

With Node.js, Playwright, Chromium and Poppler (pdftotext) installed, run `node tests/pacing.cjs`, `node tests/studocu.cjs`, `node tests/studocu-reader.cjs`, `node tests/scribd.cjs` and `node tests/extension.cjs` from the repository root. The tests use local reader fixtures.

---

## 🔬 Technical Details & Architecture

- **Manifest V3:** Adheres to modern extension guidelines using declarative script injection via `chrome.scripting.executeScript`.
- **Main World Execution (`world: 'MAIN'`):** Since Next.js attaches the document state onto the window object (`window.__NEXT_DATA__`), the download script is injected into the site's Main execution world rather than an isolated extension sandbox.
- **Request pacing:** Both readers share a delay setting saved in local extension storage. It defaults to 200 ms between pages and accepts whole milliseconds from 0 to 60000. HTTP 429 stops the export. A delay cannot resolve an access denial (HTTP 403).
- **Aspect Ratio Calibration:** Resolves common scaling issues in browser-printed PDFs by programmatically calculating physical element dimensions versus natural asset sizes:
  ```js
  const scaleX = firstImage.naturalWidth / firstImage.offsetWidth;
  const scaleY = firstImage.naturalHeight / firstImage.offsetHeight;
  ```
- **Print Media Injections:** Inject custom `@media print` CSS rules dynamically during the printing process to hide layout noise (sidebars, headers, footers) and isolate only the constructed document.

---

## ⚠️ Disclaimer & License

This project is created strictly for educational purposes and personal archival. Please respect the copyright of content owners and authors. 

Licensed under the [MIT License](LICENSE).
