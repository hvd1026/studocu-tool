// ============================================================
// Studocu Downloader - Extension Script
// Executed automatically by the Studotools Extension
// ============================================================

async function studocuDownload(pageDelayMs, marks = '.watermark', job) {
  // Runs in the page's MAIN world. The worker signals this specific export.
  const controller = new AbortController();
  const {signal} = controller;
  const stopEvent = 'stop-export-' + job?.id;
  const cancel = () => controller.abort();
  if (job) document.addEventListener(stopEvent, cancel, {once:true});
  async function interruptible(promise) {
    signal.throwIfAborted();
    let rejectAbort;
    const aborted = new Promise((_,reject) => { rejectAbort = () => reject(signal.reason); });
    signal.addEventListener('abort',rejectAbort,{once:true});
    try { return await Promise.race([promise,aborted]); }
    finally { signal.removeEventListener('abort',rejectAbort); }
  }
  try { return await prepare(); }
  finally { document.removeEventListener(stopEvent, cancel); }

  async function prepare() {
    const CONTAINER_ID = 'studotools-document-container';
    // --- Extract data from Next.js ---
    const { documentAccess, pageDataList } = window.__NEXT_DATA__?.props?.pageProps || {};
    if (!pageDataList?.length) return {error:'Wait for the Studocu reader to open and retry.'};
    const { url, objectKey, signedQueryParams } = documentAccess || {};
    const params = signedQueryParams?.global || '';
    const wait = ms => interruptible(new Promise(resolve => setTimeout(resolve, ms)));
    const readerPage = index => document.querySelector(`[data-page-index="${index}"]`);
    const scrollPositions = new Map();

    function reveal(node) {
      for (let el = node.parentElement; el; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight && !scrollPositions.has(el)) {
          scrollPositions.set(el, [el.scrollLeft, el.scrollTop]);
        }
      }
      node.scrollIntoView({block:'center', behavior:'instant'});
    }

    let ordered = [...pageDataList].sort((a,b) => a.pageNumber - b.pageNumber);
    const firstNumber = Number(ordered[0]?.pageNumber);
    const lastNumber = Number(ordered.at(-1)?.pageNumber);
    if (job && [0,1].includes(firstNumber) && Number.isSafeInteger(lastNumber) && lastNumber <= 10000 &&
        ordered.every((item,i) => Number.isInteger(+item.pageNumber) && (!i || +item.pageNumber > +ordered[i-1].pageNumber))) {
      const byNumber = new Map(ordered.map(item => [+item.pageNumber,item]));
      ordered = Array.from({length:lastNumber-firstNumber+1}, (_,i) => byNumber.get(i+firstNumber) || {missing:true, pageNumber:i+firstNumber});
    }
    if (![0,1].includes(firstNumber) || ordered.some((p,i) => Number(p.pageNumber) !== i + firstNumber)) {
      return {error:'The Studocu page list is incomplete. Reload and retry.'};
    }

    // When a page asset fails, let the visible reader load its own copy.
    // Scroll one page at a time so virtualized pages stay mounted while cloning.
    async function readRenderedPage(index, error) {
      if (!readerPage(index) && !document.querySelector('[data-page-index]')) throw error;
      const end = performance.now() + 10000;
      let revealed;
      while (performance.now() < end) {
        signal.throwIfAborted();
        const node = readerPage(index);
        if (node && node !== revealed) {
          reveal(node);
          revealed = node;
        }
        const content = node?.querySelector('.page-content, .pf');
        if (content && !node.querySelector('[aria-busy="true"]')) {
          const clone = content.cloneNode(true);
          if (clone.querySelector('[role="progressbar"], .skeleton, .loading')) {
            await wait(150);
            continue;
          }
          clone.querySelectorAll(marks + ',script,iframe,button').forEach(el => el.remove());
          const source = clone.querySelector('.pf') || clone;
          const images = [...source.querySelectorAll('img')];
          const originals = [...content.querySelectorAll('img.bi')];
          if (originals.some(img => !img.complete || img.naturalWidth <= 1 || img.naturalHeight <= 1)) {
            await wait(150);
            continue;
          }
          if ((source.textContent.trim() || images.length) &&
              images.every(img => img.getAttribute('src') || img.dataset.src)) {
            source.style.removeProperty('display');
            source.style.removeProperty('transform');
            return source;
          }
        }
        await wait(150);
      }
      throw new Error(`Page ${index+1} could not load (${error.message}). Open that page in Studocu and retry.`);
    }

    async function loadPage({pageHtml, pageNumber, pageHtmlWrapper, missing}) {
      if (missing) throw new Error('missing page metadata');
      if (!pageHtml) {
        if (!url || !objectKey) throw new Error('no page URL');
        const pageUrl = `${url}${objectKey}${pageNumber}.page${params}`;
        const res = await fetch(pageUrl, {signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
        if (res.status === 429) {
          throw Object.assign(new Error('Studocu rate limit (HTTP 429). Please try again later.'), {status:429});
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        pageHtml = await res.text();
      }
      if (!pageHtml.trim() || /<!doctype html|<html[ >]/i.test(pageHtml)) throw new Error('invalid page data');
      const template = document.createElement('template');
      template.innerHTML = `${pageHtmlWrapper || '<div>'}${pageHtml}</div>`;
      const fragment = template.content;
      // Inspect the payload before removing overlays. A failed request, an empty
      // response, a loading placeholder or a broken image is not a blank sheet.
      const payload = document.createElement('template');
      payload.innerHTML = pageHtml;
      if (payload.content.querySelector('.pf, .pc, .page-content') &&
          !fragment.textContent.trim() &&
          !fragment.querySelector('img,canvas,svg,iframe,script,object,[aria-busy=true],.loading,.skeleton,[role=progressbar],[style*="url("]')) {
        return null;
      }
      fragment.querySelectorAll(marks + ',script,iframe').forEach(el => el.remove());
      for (const img of fragment.querySelectorAll('img')) {
        const src = img.getAttribute('src');
        if (url && /^bg[0-9a-f]+\.png$/i.test(src)) img.src = url + src + params;
      }
      return fragment;
    }

    // --- Calculate scale from the first page to ensure correct PDF aspect ratio ---
    const firstPageEl = readerPage(0)?.querySelector('.page-content, .pf');
    const firstImage = firstPageEl?.querySelector('img.bi');
    if (firstImage) {
      firstImage.loading = 'eager';
      await interruptible(firstImage.decode().catch(() => {}));
    }
    const pageWidth = firstImage?.naturalWidth || firstPageEl?.offsetWidth || 794;
    const pageHeight = firstImage?.naturalHeight || firstPageEl?.offsetHeight || 1123;
    const scaleX = pageWidth / (firstImage?.offsetWidth || pageWidth);
    const scaleY = pageHeight / (firstImage?.offsetHeight || pageHeight);

    // --- Create container containing the entire document ---
    const previous = document.getElementById(CONTAINER_ID);
    if (job?.page && (previous?.dataset.job !== job.id || +previous.dataset.done !== job.page-1 ||
        +previous.dataset.total !== ordered.length)) return {error:'The document changed or expired. Start a new download.'};
    if (!job?.page) previous?.remove();

    const container = job?.page ? previous : document.createElement('div');
    container.id = CONTAINER_ID;
    if (!job?.page) container.innerHTML = '<div class="p2hv"><div id="page-container"></div></div>';
    container.dataset.total = ordered.length;

    // Keep page boundaries in print coordinates. Scale each sheet independently.
    // The reader hides .pc until it is in view. Exported copies never enter its viewport.
    const printCss = `
      #${CONTAINER_ID} :is(.p2hv, #page-container, .pf, .pc, .page-content, img.bi) {
        display:block!important; opacity:1!important; content-visibility:visible!important;
      }
      #${CONTAINER_ID} .studocu-sheet {
        position:relative; width:${pageWidth}px; height:${pageHeight}px;
        overflow:hidden; break-inside:avoid; background:white; color:black;
      }
      #${CONTAINER_ID} .studocu-sheet + .studocu-sheet { break-before:page; }
      #${CONTAINER_ID} .studocu-scale {
        width:${pageWidth/scaleX}px; height:${pageHeight/scaleY}px;
        transform:scale(${scaleX},${scaleY}); transform-origin:top left;
      }
      #${CONTAINER_ID} :is(.p2hv,#page-container,.pf) {
        position:relative!important; inset:auto!important; margin:0!important; padding:0!important;
        transform:none!important; box-shadow:none!important; border:0!important;
        break-before:auto!important; break-after:auto!important;
      }
      #${CONTAINER_ID} :is(.p2hv,#page-container) {
        width:${pageWidth}px!important; height:auto!important; overflow:visible!important;
      }
      @media screen {
        #${CONTAINER_ID} { position:fixed; top:0; left:-100000px; visibility:hidden; pointer-events:none; }
      }
      @media print {
        @page { margin:0; size:${pageWidth}px ${pageHeight}px; }
        html, body, #${CONTAINER_ID} {
          display:block!important; position:static!important; margin:0!important; padding:0!important;
          height:auto!important; width:auto!important; overflow:visible!important; opacity:1!important;
          transform:none!important; visibility:visible!important;
        }
        body > *:not(#${CONTAINER_ID}) { display:none!important; }
        #${CONTAINER_ID} * { visibility:visible!important; }
        #${CONTAINER_ID} :is(.pf,.page-content,.pc,.bi) { display:block!important; }
      }
    `;

    const style = document.createElement('style');
    style.textContent = printCss;
    if (!job?.page) {
      container.append(style);
      document.body.append(container);
      if (job) container.dataset.job = job.id;
    }
    delete container.dataset.pending;

    const pages = container.querySelector('#page-container');
    let done = Number(container.dataset.done) || 0;
    async function mount(slot, content) {
      const images = [...content.querySelectorAll('img')];
      if (!content.textContent.trim() && !images.length) throw new Error('empty page');
      slot.replaceChildren(content);
      for (const layer of slot.querySelectorAll('.pf,.pc,.page-content,img.bi')) {
        layer.style.setProperty('display','block','important');
      }
      await Promise.all(images.map(img => {
        img.loading = 'eager';
        if (img.dataset.src && (!img.getAttribute('src') || img.src.startsWith('data:image/gif'))) {
          img.src = img.dataset.src;
        }
        return interruptible(img.decode());
      }));
      const range = document.createRange();
      const box = slot.parentElement.getBoundingClientRect();
      const intersects = r => r.width > 0 && r.height > 0 && r.right > box.left &&
        r.left < box.right && r.bottom > box.top && r.top < box.bottom;
      const hasImage = images.some(img => img.naturalWidth > 1 && img.naturalHeight > 1 &&
        intersects(img.getBoundingClientRect()));
      if (!hasImage) {
        const walker = document.createTreeWalker(slot, NodeFilter.SHOW_TEXT);
        let hasText = false;
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          if (!text.textContent.trim() || text.parentElement.closest('style,script')) continue;
          range.selectNodeContents(text);
          if (intersects(range.getBoundingClientRect())) {
            hasText = true;
            break;
          }
        }
        if (!hasText) throw new Error('no rendered text or image');
      }
      container.dataset.done = ++done;
    }

    try {
      for (let i = done; i < ordered.length; i++) {
        signal.throwIfAborted();
        if (i && job?.page !== i+1) await wait(pageDelayMs);
        const sheet = pages.appendChild(document.createElement('div'));
        sheet.className = 'studocu-sheet';
        const slot = sheet.appendChild(document.createElement('div'));
        slot.className = 'studocu-scale';
        try {
          const blank = job?.page === i+1 && job.keep;
          const content = blank ? null : await loadPage(ordered[i]);
          if (content === null) container.dataset.done = ++done;
          else await mount(slot, content);
        } catch (error) {
          if (signal.aborted || error.status === 429) throw error;
          container.dataset.reading = i+1;
          try {
            await mount(slot, await readRenderedPage(i, error));
          } catch (failure) {
            if (signal.aborted || !job) throw failure;
            sheet.remove();
            container.dataset.done = done;
            const pending = crypto.randomUUID();
            container.dataset.pending = pending;
            setTimeout(() => {
              if (container.dataset.pending === pending) container.remove();
            }, 300000);
            return {pending:i+1, pages:ordered.length, reason:error.message};
          } finally {
            delete container.dataset.reading;
          }
        }
      }
    } catch (err) {
      container.remove();
      return {error:err.message || 'Could not prepare Studocu pages.'};
    } finally {
      for (const [el, [left,top]] of scrollPositions) el.scrollTo({left,top,behavior:'instant'});
    }

    // --- Wait for fonts to finish loading ---
    await interruptible(document.fonts?.ready);
    if (!document.hidden) await interruptible(new Promise(r => setTimeout(r,32)));

    setTimeout(() => container.remove(), 300000);
    return {ok:true, pages:ordered.length};
  }
}
