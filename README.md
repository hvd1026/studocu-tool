# ⚡ Studocu & Scribd Downloader

A Chrome extension (Manifest V3) for saving Studocu and Scribd documents through the browser print dialog. Watermark removal and the standalone DevTools snippet are available for Studocu only.

> [!NOTE]
> This entire project was **vibe-coded** using **Antigravity**, the powerful agentic AI coding assistant developed by the Google DeepMind team. Just guiding the vibe! 🚀

---

## ✨ Features

- 💧 **Watermark Remover:** Clears tracking cookies (`sd_docs`) in a single click, instantly unlocking cleaner document views.
- 📄 **High-Quality PDF Export:** Fetches original HTML pages, full background images, and fonts directly from Next.js state data in parallel, assembling them perfectly for export.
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

### Scribd

Open a document you have permission to save and wait for the reader to load. Click the extension icon to grant temporary access to that tab. Choose **Save as PDF**, then select **Save as PDF** in the print dialog. If pages are missing, check your access and reload the reader. Protected ebooks and readers without accessible page data may not work.

The Scribd reader integration uses the page discovery and print scaling approach from [PerfectDraft/studocu-downloader](https://github.com/PerfectDraft/studocu-downloader/tree/05f218b). It loads up to six pages at once and keeps the original reader open.

### Automatic preparation before printing

**Save as PDF** clears the Studocu `sd_docs` cookie when present and waits for the refreshed document. Keep the popup open through the refresh. Scribd combines pages embedded in the reader with those loaded from the document CDN. Both paths remove recognized watermark elements from the print copy and wait for images and fonts. Marks embedded in image pixels remain. If a required page fails to load, retry after checking access.

### Removing Watermarks manually (Studocu)
1. Go to any supported Studocu document page.
2. Click the **Studocu & Scribd Downloader** extension icon in your browser toolbar.
3. Click the **Remove Watermark** button.
4. The extension will automatically clear the tracking cookies and reload the tab, revealing the clean document.

### Downloading as PDF
1. Ensure the page has loaded completely.
2. Click the extension icon to view document metadata (Title and Total Pages).
3. Click the **Save as PDF** button.
4. The extension will fetch and compile all document pages in the background.
5. Once completed, the browser print dialog will appear. Set the Destination to **Save as PDF**, select paper size, and save the document!

---

## 🔬 Technical Details & Architecture

- **Manifest V3:** Adheres to modern extension guidelines using declarative script injection via `chrome.scripting.executeScript`.
- **Main World Execution (`world: 'MAIN'`):** Since Next.js attaches the document state onto the window object (`window.__NEXT_DATA__`), the download script is injected into the site's Main execution world rather than an isolated extension sandbox.
- **Parallel Downloading:** Rather than loading pages sequentially, the download manager triggers fetches in parallel using `Promise.all`, maximizing speed and resource efficiency.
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
