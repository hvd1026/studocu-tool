// Passed by value to chrome.scripting.executeScript in the reader's MAIN world.
// Keep helpers local so the popup and export use the same document discovery.
async function scribd(action, pageDelayMs) {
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
      if (!el.querySelector('.text_layer, .image_layer, img')) continue;
      const item = readerPages.find(p => +p?.pageNum === number);
      pages.set(number, {number, inline:el.outerHTML,
        width:+item?.origWidth || parseFloat(el.style.width) || 902,
        height:+item?.origHeight || parseFloat(el.style.height) || 1167});
    }
  }
  collectInline();
  if (!action) return {title, pages:expected || pages.size};

  const pause = () => new Promise(resolve => setTimeout(resolve, pageDelayMs));
  const request = async url => {
    const res = await fetch(url, {signal:AbortSignal.timeout(20000)});
    if (res.status === 403 || res.status === 429) {
      const message = res.status === 429 ? 'Rate limit reached. Try again later.' : 'Check document access.';
      throw Object.assign(new Error(`Scribd HTTP ${res.status}. ${message}`), {status:res.status});
    }
    if (!res.ok) throw new Error('Could not load document data.');
    return res.text();
  };

  function makeSheet(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const content = template.content;
    if (!content.querySelector('.newpage, .text_layer, .image_layer, img')) throw new Error("Empty page");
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
    if (!content.textContent.trim() && !content.querySelector('img')) throw new Error("Empty page");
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
        if (error.status) throw error;
      }
    }
    throw new Error('Could not load page ' + page.number + '. Reload Scribd and try again.');
  }

  if (document.getElementById('scribd-print')) return {error:'An export is already running.'};
  const root = document.createElement('div');
  root.id = 'scribd-print';
  let prepared = false;
  document.body.append(root);
  try {
    if (!pages.size || pages.size < expected) {
      try { collect(await request('/document/' + id + '/token')); }
      catch (error) { if (error.status) throw error; }
      await pause();
    }
    collectInline();
    const list = [...pages.values()].sort((a,b) => a.number - b.number);
    if (!list.length || (expected && list.length !== expected) || list.some((p,i) => p.number !== i+1)) {
      const missing = list.findIndex((p,i) => p.number !== i+1);
      const first = missing < 0 ? list.length + 1 : missing + 1;
      throw new Error(`Found ${list.length} of ${expected || '?'} pages. Check page ${first} in the reader and retry.`);
    }
    const {width, height} = list[0];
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
    root.append(style);
    root.dataset.total = list.length;
    for (const [i,page] of list.entries()) {
      if (i) await pause();
      const sheet = await loadPage(page);
      root.append(sheet);
      try {
        await Promise.all([...sheet.querySelectorAll('img')].map(img => img.decode()));
        root.dataset.done = i+1;
      } catch {
        throw new Error('Could not load the image on page ' + page.number + '. Please retry.');
      }
    }
    // Layout zoom keeps text near the bottom inside Chrome's print fragment.
    for (const layer of root.querySelectorAll('.text_layer')) {
      const transform = getComputedStyle(layer).transform;
      const scale = transform === 'none' ? 0.2 : new DOMMatrix(transform).a;
      layer.style.setProperty('transform', 'none', 'important');
      layer.style.setProperty('zoom', scale, 'important');
    }
    await document.fonts.ready;
    prepared = true;
    setTimeout(() => root.remove(), 300000);
    return {ok:true, pages:list.length};
  } catch (err) {
    return {error:err.message || 'Could not prepare this document.'};
  } finally {
    if (!prepared) root.remove();
  }
}
