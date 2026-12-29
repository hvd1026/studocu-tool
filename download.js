// ============================================================
// Studocu Downloader - Extension Script
// Executed automatically by the Studotools Extension
// ============================================================

(async () => {
  // --- Detect sandboxed frames where window.print() is ignored ---
  function isLikelySandboxed() {
    try {
      const frame = window.frameElement;
      if (frame) {
        const sandbox = frame.getAttribute('sandbox');
        if (sandbox !== null) {
          const tokens = sandbox.split(/\s+/).filter(Boolean);
          return !tokens.includes('allow-modals');
        }
        return false;
      }
    } catch (e) {
      // Cross-origin parent: frameElement access may throw
    }

    try {
      if (window.origin === 'null') return true;
    } catch (e) {}

    try {
      // Cross-origin iframe: cannot inspect sandbox attribute
      if (window.self !== window.top) return true;
    } catch (e) {
      return true;
    }

    return false;
  }

  const CONTAINER_ID = 'studotools-document-container';
  const needsExternalPrint = isLikelySandboxed();

  // Open a print window immediately (while user activation is still available)
  // so the browser popup blocker is less likely to block it.
  let preopenedPrintWindow = null;
  if (needsExternalPrint) {
    try {
      preopenedPrintWindow = window.open('about:blank', '_blank');
      if (preopenedPrintWindow) {
        try {
          preopenedPrintWindow.document.write(
            '<!doctype html><html><head><meta charset="utf-8"><title>Preparing document...</title></head>' +
            '<body style="font-family:system-ui,sans-serif;padding:24px;color:#333">Preparing document for printing...</body></html>'
          );
          preopenedPrintWindow.document.close();
        } catch (e) {}
      }
    } catch (e) {}
  }

  // --- Extract data from Next.js ---
  const { documentAccess, pageDataList, seoData } = window.__NEXT_DATA__.props.pageProps;
  const { url, objectKey, signedQueryParams } = documentAccess;
  const params = signedQueryParams.global;

  const ordered = [...pageDataList].sort((a,b) => a.pageNumber - b.pageNumber);
  const firstNumber = Number(ordered[0]?.pageNumber);
  if (![0,1].includes(firstNumber) || ordered.some((p,i) => Number(p.pageNumber) !== i + firstNumber)) {
    throw new Error('The Studocu page list is incomplete. Reload and retry.');
  }

  // --- Fetch each page in parallel ---
  async function loadPage({ pageHtml, pageNumber, pageHtmlWrapper }) {
    if (!pageHtml) {
      const pageUrl = `${url}${objectKey}${pageNumber}.page${params}`;
      const backgroundFile = `bg${pageNumber.toString(16)}.png`;
      const backgroundUrl = `${url}${backgroundFile}${params}`;

      const res = await fetch(pageUrl, {signal:AbortSignal.timeout(20000)});
      if (!res.ok) throw new Error('Could not load Studocu page ' + pageNumber + '.');
      const text = await res.text();

      // Replace background filename with full URL for correct image rendering
      pageHtml = text.replace(backgroundFile, backgroundUrl);
    }

    if (!pageHtml.trim() || /<!doctype html|<html[ >]/i.test(pageHtml)) {
      throw new Error('Invalid Studocu page ' + pageNumber + '.');
    }
    return `${pageHtmlWrapper}${pageHtml}</div>`;
  }

  const pageContents = [];
  for (let i = 0; i < ordered.length; i += 6) {
    pageContents.push(...await Promise.all(ordered.slice(i, i+6).map(loadPage)));
  }

  // --- Calculate scale from the first page to ensure correct PDF aspect ratio ---
  const firstPageEl = document.querySelector('div[data-page-index="0"] .page-content');
  const firstImage = firstPageEl?.querySelector('img.bi');
  if (!firstImage) throw new Error('Studocu preview is still loading. Retry in a moment.');
  await firstImage.decode();

  // Temporarily display if hidden to read dimensions
  const wasHidden = firstPageEl.style.display === 'none';
  if (wasHidden) firstPageEl.style.display = 'block';
  const scaleX = firstImage.naturalWidth / firstImage.offsetWidth;
  const scaleY = firstImage.naturalHeight / firstImage.offsetHeight;
  if (wasHidden) firstPageEl.style.display = 'none'; // Hide again

  if (!Number.isFinite(scaleX + scaleY)) throw new Error('Could not measure the first page.');
  const pageWidth = firstImage.naturalWidth;
  const pageHeight = firstImage.naturalHeight;

  // --- Create container containing the entire document ---
  document.getElementById(CONTAINER_ID)?.remove(); // Remove if already exists from previous runs

  const innerHtml = `
    <div class="p2hv" style="transform:scale(${scaleX},${scaleY});transform-origin:top left;">
      <div id="page-container">${pageContents.join('')}</div>
    </div>
  `;

  const container = document.createElement('div');
  container.id = CONTAINER_ID;
  container.innerHTML = innerHtml;
  container.querySelectorAll('.watermark, .watermark_layer, [data-watermark]').forEach(el => el.remove());

  // --- CSS: hide by default, display only when printing ---
  const printCss = `
    @page {
      margin: 0;
      size: ${pageWidth}px ${pageHeight}px;
    }

    @media print {
      body > *:not(#${CONTAINER_ID}) { display: none !important; }
      #${CONTAINER_ID}, #${CONTAINER_ID} * {
        visibility: visible !important;
        box-shadow: none !important;

        border: none !important;
      }
      #${CONTAINER_ID} #page-container > * + * {
        break-before: page;
      }
    }
  `;

  const style = document.createElement('style');
  style.textContent = `#${CONTAINER_ID} { visibility: hidden; }\n${printCss}`;
  container.append(style);
  document.body.append(container);

  // --- Wait for all images to finish loading ---
  const images = Array.from(container.querySelectorAll('img'));
  try {
    await Promise.all(images.map(img => {
      img.loading = 'eager';
      return img.decode();
    }));
  } catch {
    container.remove();
    throw new Error('Some Studocu images failed to load. Retry before printing.');
  }

  // --- Wait for fonts to finish loading ---
  await document.fonts?.ready;
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  // --- Helpers for printing from a sandboxed document ---
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[c]);
  }

  function buildStandaloneHtml(title, autoPrint) {
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .filter(el => !container.contains(el))
      .map(el => {
        if (el.tagName === 'LINK') {
          const href = new URL(el.getAttribute('href') || '', document.baseURI).href;
          return `<link rel="stylesheet" href="${escapeHtml(href)}">`;
        }
        return el.outerHTML;
      })
      .join('\n');

    const autoPrintScript = autoPrint ? `
      <script>
        window.addEventListener('load', async () => {
          try {
            const imgs = Array.from(document.images);
            await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => {
              img.onload = img.onerror = r;
            })));
            await document.fonts?.ready;
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            window.addEventListener('afterprint', () => setTimeout(() => window.close(), 500), { once: true });
            window.focus();
            window.print();
          } catch (e) {}
        });
      </script>
    ` : '';

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <base href="${escapeHtml(document.baseURI)}">
  ${styles}
  <style>
    html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
    #${CONTAINER_ID} { visibility: visible !important; }
    #studotools-print-hint {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483647;
      max-width: 360px;
      padding: 12px 16px;
      border-radius: 8px;
      background: #1f2937;
      color: #fff;
      font: 14px/1.4 system-ui, -apple-system, sans-serif;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
    }
    #studotools-print-hint kbd {
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.15);
    }
    ${printCss}
    @media print {
      #studotools-print-hint { display: none !important; }
    }
  </style>
</head>
<body>
  <div id="${CONTAINER_ID}">${innerHtml}</div>
  <div id="studotools-print-hint">If the print dialog was blocked, press <kbd>Ctrl+P</kbd> (<kbd>Cmd+P</kbd> on Mac) to save as PDF.</div>
  ${autoPrintScript}
</body>
</html>`;
  }

  async function waitForDocumentReady(doc, win) {
    const docImages = Array.from(doc.images || []);
    await Promise.all(docImages.map(img =>
      img.complete ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = r; })
    ));

    try {
      await doc.fonts?.ready;
    } catch (e) {}

    try {
      await new Promise(r => {
        if (win.requestAnimationFrame) {
          win.requestAnimationFrame(() => win.requestAnimationFrame(r));
        } else {
          setTimeout(r, 50);
        }
      });
    } catch (e) {
      await new Promise(r => setTimeout(r, 50));
    }
  }

  async function tryPopulateAndPrint(win, html) {
    if (!win) return false;

    try {
      const doc = win.document;
      doc.open();
      doc.write(html);
      doc.close();

      await waitForDocumentReady(doc, win);

      win.addEventListener('afterprint', () => {
        setTimeout(() => {
          try { win.close(); } catch (e) {}
        }, 500);
      }, { once: true });

      try {
        win.focus();
        win.print();
      } catch (e) {}

      return true;
    } catch (e) {
      return false;
    }
  }

  async function tryPrintInParent() {
    let parentWin, parentDoc;
    try {
      if (window.parent === window) return false;
      parentWin = window.parent;
      parentDoc = parentWin.document;
      if (!parentDoc || !parentDoc.body) return false;
    } catch (e) {
      return false;
    }

    try {
      parentDoc.getElementById(CONTAINER_ID)?.remove();

      const wrapper = parentDoc.createElement('div');
      wrapper.id = CONTAINER_ID;
      wrapper.innerHTML = innerHtml;

      const injectedNodes = [];
      document.querySelectorAll('style, link[rel="stylesheet"]').forEach(el => {
        if (container.contains(el)) return;
        const clone = parentDoc.importNode(el, true);
        clone.setAttribute('media', 'print');
        if (clone.tagName === 'LINK') {
          clone.setAttribute('href', new URL(el.getAttribute('href') || '', document.baseURI).href);
        }
        injectedNodes.push(clone);
      });

      const ourStyle = parentDoc.createElement('style');
      ourStyle.textContent = `#${CONTAINER_ID} { visibility: hidden; }\n${printCss}`;
      injectedNodes.push(ourStyle);

      parentDoc.body.append(...injectedNodes, wrapper);

      const parentImages = Array.from(wrapper.querySelectorAll('img'));
      await Promise.all(parentImages.map(img =>
        img.complete ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = r; })
      ));
      try {
        await parentDoc.fonts?.ready;
      } catch (e) {}
      try {
        await new Promise(r => parentWin.requestAnimationFrame(() => parentWin.requestAnimationFrame(r)));
      } catch (e) {
        await new Promise(r => setTimeout(r, 50));
      }

      const cleanup = () => {
        wrapper.remove();
        injectedNodes.forEach(node => node.remove());
      };
      parentWin.addEventListener('afterprint', () => setTimeout(cleanup, 500), { once: true });

      try {
        parentWin.focus();
        parentWin.print();
      } catch (e) {}

      return true;
    } catch (e) {
      return false;
    }
  }

  function showPrintFallbackHint(blobUrl) {
    const hint = document.createElement('div');
    hint.id = 'studotools-print-fallback-hint';
    hint.style.cssText = [
      'position:fixed',
      'right:16px',
      'bottom:16px',
      'z-index:2147483647',
      'max-width:380px',
      'padding:14px 16px',
      'border-radius:10px',
      'background:#1f2937',
      'color:#fff',
      'font:14px/1.5 system-ui,-apple-system,sans-serif',
      'box-shadow:0 6px 24px rgba(0,0,0,0.3)'
    ].join(';');
    hint.innerHTML = '<div style="margin-bottom:8px">The print dialog was blocked by the page sandbox. Press <b>Ctrl+P</b> (<b>Cmd+P</b> on Mac) to save as PDF.</div>';

    if (blobUrl) {
      const link = document.createElement('a');
      link.href = blobUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Open print view';
      link.style.cssText = [
        'display:inline-block',
        'padding:6px 12px',
        'border-radius:6px',
        'background:#fff',
        'color:#111',
        'text-decoration:none',
        'font-weight:600',
        'cursor:pointer'
      ].join(';');
      hint.append(link);
    }

    document.body.append(hint);
  }

  // --- Print PDF ---
  if (!needsExternalPrint) {
    const originalTitle = document.title;
    document.title = seoData.originalTitle;
    try {
      window.print();
      return {ok:true};
    } finally {
      document.title = originalTitle;
      container.remove();
    }
  }

  const title = seoData.originalTitle;
  let handled = false;

  // 1. Try writing into the window opened before the async work
  if (preopenedPrintWindow) {
    handled = await tryPopulateAndPrint(preopenedPrintWindow, buildStandaloneHtml(title, false));
  }

  // 2. Fall back to a blob page with its own print script
  let printBlobUrl = null;
  const getPrintBlobUrl = () => {
    if (!printBlobUrl) {
      printBlobUrl = URL.createObjectURL(new Blob(
        [buildStandaloneHtml(title, true)],
        { type: 'text/html' }
      ));
    }
    return printBlobUrl;
  };

  if (!handled) {
    if (preopenedPrintWindow) {
      try {
        preopenedPrintWindow.location.href = getPrintBlobUrl();
        handled = true;
      } catch (e) {}
    }

    if (!handled) {
      try {
        const win = window.open(getPrintBlobUrl(), '_blank');
        if (win) handled = true;
      } catch (e) {}
    }
  }

  // 3. Try printing from a same-origin parent frame
  if (!handled) {
    handled = await tryPrintInParent();
  }

  if (!handled) {
    showPrintFallbackHint(getPrintBlobUrl());
  }

  if (printBlobUrl) {
    setTimeout(() => URL.revokeObjectURL(printBlobUrl), 10 * 60 * 1000);
  }
  return {ok:true};
})().catch(err => ({error:err.message || 'Could not prepare Studocu pages.'}));
