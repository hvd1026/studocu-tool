# Background downloads and cancellation

Keep one export per reader tab in a Manifest V3 service worker. The sidebar reconnects to the tab job and renders its current state. The active reader opens Chrome’s print dialog when preparation is complete.

- [x] Move preparation, page choices and PDF export out of the popup.
- [x] Cancel pending reader requests and delays or a pending choice.
- [x] Test closing and reopening the popup, cancellation, retries, and print preview in Chromium.

## Sidebar
- [x] Replace the popup with a window-wide panel that follows tabs and keeps existing downloads.
- [x] Test browser action, tab switching and exports, then verify window.print().
