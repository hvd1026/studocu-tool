// Passed by value to chrome.scripting.executeScript in the reader's MAIN world.
// Keep helpers local so the sidebar and export use the same document discovery.
async function scribd(action, pageDelayMs, job) {
  const id = location.pathname.match(/\/(?:document|doc|presentation|read|embeds)\/(\d+)(?:\/|$)/)?.[1];
  if (!id || !/(^|\.)scribd\.com$/.test(location.hostname)) return null;
  const marks = '.watermark, .watermark_layer, .scribd-watermark, [data-watermark]';
  if (action === 'clean') {
    const selector = `:is(.outer_page, .newpage, .page_container) :is(${marks})`;
    const count = document.querySelectorAll(selector).length;
    // Also hide overlays created later by the virtualized reader.
    if (!document.getElementById('scribd-hide-marks')) {
      const style = document.createElement('style');
      style.id = 'scribd-hide-marks';
      style.textContent = selector + ' { display:none !important }';
      document.head.append(style);
    }
    return {count};
  }
  const title = document.title.replace(/\s*[|–-]\s*Scribd.*$/i, '').trim() || 'Scribd ' + id;
  const total = document.querySelector('[data-e2e="total-pages"]')?.textContent;
  const readerPages = Object.values((window.docManager || window.__docManager)?.pages || {});
  const expected = Number(total?.split('/').pop().replace(/\D/g, '')) ||
    Math.max(0, ...readerPages.map(p => Number(p?.pageNum) || 0));
  const pages = new Map();
  let hash;
  function collect(text, size = {}) {
    const pattern = /https?:\/\/(html(?:2?-f)?)\.scribdassets\.com\/([\w-]+)\/pages\/(\d+)-([\w-]+)\.jsonp/g;
    for (const [, host, doc, number, key] of text.replaceAll('\\/', '/').matchAll(pattern)) {
      hash ??= doc;
      if (hash !== doc || pages.has(+number)) continue;
      pages.set(+number, {host, number:+number, key, width:+size.origWidth || 902, height:+size.origHeight || 1167});
    }
  }

  for (const item of readerPages) {
    if (item?.contentUrl) collect(item.contentUrl, item);
  }
  if (!pages.size || pages.size < expected) {
    const scripts = Array.from(document.querySelectorAll('script:not([src])'), s => s.textContent);
    for (const script of scripts) {
      for (const [block] of script.matchAll(/addPage\(\s*\{[\s\S]*?\}\s*\)/g)) {
        collect(block, {
          origWidth: block.match(/origWidth["']?\s*:\s*(\d+)/)?.[1],
          origHeight: block.match(/origHeight["']?\s*:\s*(\d+)/)?.[1]
        });
      }
    }
    if (!pages.size) for (const script of scripts) collect(script);
  }
  // The reader embeds the first few sheets directly, without contentUrl.
  function collectInline() {
    for (const el of document.querySelectorAll('.newpage[id^="page"]')) {
      const number = Number(el.id.match(/^page(\d+)$/)?.[1]);
      if (!number || pages.has(number) || (expected && number > expected)) continue;
      if (el.closest('#scribd-print') || el.matches('[aria-busy=true],.loading,.skeleton')) continue;
      if (!el.querySelector('.text_layer, .image_layer, img') && !el.matches('[data-loaded=true]')) continue;
      const item = readerPages.find(p => +p?.pageNum === number);
      pages.set(number, {number, inline:el.outerHTML,
        width:+item?.origWidth || parseFloat(el.style.width) || 902,
        height:+item?.origHeight || parseFloat(el.style.height) || 1167});
    }
  }
  collectInline();
  if (!action) return {title, pages:expected || pages.size};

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
    const pause = () => interruptible(new Promise(resolve => setTimeout(resolve, pageDelayMs)));
    const request = async url => {
      const res = await fetch(url, {signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
      if (res.status === 403 || res.status === 429) {
        const message = res.status === 429 ? 'Rate limit reached. Try again later.' : 'Check document access.';
        throw Object.assign(new Error(`Scribd HTTP ${res.status}. ${message}`), {status:res.status});
      }
      if (!res.ok) throw new Error('Could not load document data (HTTP ' + res.status + ').');
      return res.text();
    };

    function makeSheet(html) {
      const template = document.createElement('template');
      template.innerHTML = html;
      const content = template.content;
      if (!content.querySelector('.newpage, .text_layer, .image_layer, img')) throw new Error("Empty page");
      const blank = content.querySelector('.newpage, .text_layer, .image_layer') &&
        !content.textContent.trim() && !content.querySelector('img,canvas,svg,script,iframe,object,[aria-busy=true],.loading,.skeleton,[role=progressbar],[style*="url("]');
      content.querySelectorAll(marks).forEach(el => el.remove());
      for (const page of content.querySelectorAll('.newpage')) {
        page.style.transform = 'none';
        page.style.display = 'block';
      }
      for (const el of content.querySelectorAll('*')) {
        if (!['DIV','SPAN','P','BR','IMG','B','I','STRONG','EM','A','SUP','SUB'].includes(el.tagName)) {
          el.remove();
          continue;
        }
        for (const attr of el.getAttributeNames()) {
          if (!['class','style','src','orig','width','height','dir'].includes(attr)) el.removeAttribute(attr);
        }
        if (el.tagName === 'IMG') {
          const source = el.getAttribute('orig') || el.getAttribute('src') || '';
          const url = new URL(source.replace(/^html[\w.-]+\//, 'https://$&'), location.href);
          if (url.hostname === 'html.scribd.com') url.hostname = 'html.scribdassets.com';
          if (!/(^|\.)(scribdassets|scribd)\.com$/.test(url.hostname)) throw new Error();
          url.protocol = 'https:';
          el.src = url.href;
        }
      }
      if (!blank && !content.textContent.trim() && !content.querySelector('img')) throw new Error("Empty page");
      const sheet = document.createElement('div');
      sheet.append(content);
      return sheet;
    }

    async function loadPage(page) {
      if (page.inline) return makeSheet(page.inline);
      const hosts = new Set([page.host, 'html', 'html2-f']);
      for (const host of hosts) {
        if (host !== page.host) await pause();
        try {
          const text = await request('https://' + host + '.scribdassets.com/' + hash +
            '/pages/' + page.number + '-' + page.key + '.jsonp');
          // Parse the payload as data. Never execute the CDN callback.
          const payload = text.match(/\(\s*(\[[\s\S]*\])\s*\)\s*;?\s*$/);
          const html = payload ? JSON.parse(payload[1])[0] : text;
          return makeSheet(html);
        } catch (error) {
          if (signal.aborted || error.status) throw error;
        }
      }
      throw new Error('Could not load page ' + page.number + '. Reload Scribd and try again.');
    }

    const previous = document.getElementById('scribd-print');
    if (job?.page && (previous?.dataset.job !== job.id || +previous.dataset.done !== job.page-1)) {
      return {error:'The document changed or expired. Start a new download.'};
    }
    if (previous && !job?.page) {
      if (!previous.dataset.pending) return {error:'An export is already running.'};
      previous.remove();
    }
    const root = job?.page ? previous : document.createElement('div');
    if (job) root.dataset.job = job.id;
    delete root.dataset.pending;
    root.id = 'scribd-print';
    let prepared = false;
    document.body.append(root);
    try {
      if (!pages.size || pages.size < expected) {
        try { collect(await request('/document/' + id + '/token')); }
        catch (error) { if (signal.aborted || error.status === 429 || (!job && error.status)) throw error; }
        await pause();
      }
      collectInline();
      let list = [...pages.values()].sort((a,b) => a.number - b.number);
      const size = list[0];
      const totalPages = expected || list.at(-1)?.number;
      if (job && size && totalPages <= 10000 && list.at(-1).number <= totalPages) {
        list = Array.from({length:totalPages}, (_,i) => pages.get(i+1) || {number:i+1,missing:true});
      }
      if (job?.page && +root.dataset.total !== list.length) throw new Error('Page count changed. Start a new download.');
      if (!list.length || (expected && list.length !== expected) || list.some((p,i) => p.number !== i+1)) {
        const missing = list.findIndex((p,i) => p.number !== i+1);
        const first = missing < 0 ? list.length + 1 : missing + 1;
        throw new Error(`Found ${list.length} of ${expected || '?'} pages. Check page ${first} in the reader and retry.`);
      }
      const {width, height} = size;
      const style = document.createElement('style');
      style.textContent = `
        #scribd-print {position:fixed; left:-100000px; top:0; visibility:hidden; width:${width}px}
        #scribd-print > div {position:relative; overflow:hidden; width:${width}px; height:${height}px; background:white; color:black}
        @media print {
          @page {size:${width}px ${height}px; margin:0}
          html, body {display:block!important; margin:0!important; padding:0!important; height:auto!important; overflow:visible!important}
          body > :not(#scribd-print) {display:none!important}
          #scribd-print {position:static!important; visibility:visible!important}
          #scribd-print > div + div {break-before:page}
        }`;
      if (!job?.page) root.append(style);
      root.dataset.total = list.length;
      for (let i = Number(root.dataset.done) || 0; i < list.length; i++) {
        signal.throwIfAborted();
        const page = list[i];
        if (i && job?.page !== i+1) await pause();
        let sheet;
        try {
          if (job?.page === i+1 && job.keep) {
            sheet = document.createElement('div');
          } else {
            try {
              if (page.missing) throw new Error('Missing page data.');
              sheet = await loadPage(page);
              await Promise.all([...sheet.querySelectorAll('img')].map(img => interruptible(img.decode())));
            } catch (error) {
              if (signal.aborted || error.status === 429) throw error;
              sheet = null;
              const node = document.querySelector(`.newpage#page${i+1}`);
              if (!node || root.contains(node)) throw error;
              const positions = [];
              for (let el = node.parentElement; el; el = el.parentElement) {
                if (el.scrollHeight > el.clientHeight) positions.push([el,el.scrollLeft,el.scrollTop]);
              }
              try {
                node.scrollIntoView({block:'center',behavior:'instant'});
                for (let attempt = 0; attempt < 20; attempt++) {
                  signal.throwIfAborted();
                  const current = document.getElementById('page' + (i+1));
                  if (current && !current.matches('[aria-busy=true],.loading,.skeleton') &&
                      (current.textContent.trim() || current.querySelector('img[src],img[orig]'))) {
                    sheet = makeSheet(current.outerHTML);
                    await Promise.all([...sheet.querySelectorAll('img')].map(img => interruptible(img.decode())));
                    break;
                  }
                  await new Promise(resolve => setTimeout(resolve, 150));
                }
                if (!sheet) throw error;
              } finally {
                for (const [el,left,top] of positions) el.scrollTo({left,top,behavior:'instant'});
              }
            }
          }
          root.append(sheet);
          root.dataset.done = i+1;
        } catch (error) {
          if (signal.aborted || error.status === 429 || !job) throw error;
          root.dataset.done = i;
          const pending = crypto.randomUUID();
          root.dataset.pending = pending;
          prepared = true;
          setTimeout(() => {
            if (root.dataset.pending === pending) root.remove();
          }, 300000);
          return {pending:i+1, pages:list.length, reason:error.message};
        }
      }
      // Layout zoom keeps text near the bottom inside Chrome's print fragment.
      for (const layer of root.querySelectorAll('.text_layer')) {
        const transform = getComputedStyle(layer).transform;
        const scale = transform === 'none' ? 0.2 : new DOMMatrix(transform).a;
        layer.style.setProperty('transform', 'none', 'important');
        layer.style.setProperty('zoom', scale, 'important');
      }
      await interruptible(document.fonts.ready);
      prepared = true;
      setTimeout(() => root.remove(), 300000);
      return {ok:true, pages:list.length};
    } catch (err) {
      return {error:err.message || 'Could not prepare this document.'};
    } finally {
      if (!prepared) root.remove();
    }
  }
}
