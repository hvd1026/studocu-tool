const element = id => document.getElementById(id);
const download = element('download');
const watermark = element('watermark');
const theme = element('theme');
const statusEl = element('status');
const delay = element('delay');

delay.oninput = () => {
  if (delay.validity.valid) chrome.storage.local.set({pageDelayMs:delay.valueAsNumber});
};

function setTheme(dark) {
  document.body.classList.toggle('dark', dark);
  theme.setAttribute('aria-pressed', dark);
}
chrome.storage.local.get(['theme'], saved => {
  setTheme(saved.theme ? saved.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
});
theme.onclick = () => {
  const dark = !document.body.classList.contains('dark');
  setTheme(dark);
  chrome.storage.local.set({theme:dark ? 'dark' : 'light'});
};

function statusMessage(text, error = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', error);
}

// Never hide a wrapper containing a page, text layer or background image.
const markSelector = ':is(.watermark, .watermark_layer, [data-watermark], [data-testid*="watermark" i], [class*="watermark" i])' +
  ':not(.pf,.pc,.bi,.page-content):not(:has(.pf,.pc,.bi,.page-content,.t))';

function studocuInfo(clean = false, marks) {
  if (/Studocu - Access Blocked/i.test(document.title)) return {blocked:true};
  if (clean) {
    const selector = '[data-page-index] ' + marks;
    const count = document.querySelectorAll(selector).length;
    if (!document.getElementById('studotools-hide-marks')) {
      const style = document.createElement('style');
      style.id = 'studotools-hide-marks';
      style.textContent = selector + ' {display:none!important}';
      document.head.append(style);
    }
    return {count};
  }
  const props = window.__NEXT_DATA__?.props?.pageProps;
  if (!props?.pageDataList?.length) return null;
  return {title:props.seoData?.originalTitle || document.title, pages:props.pageDataList.length};
}

// The reader may rewrite the slug, query string, page anchor or trailing slash.
function documentKey(url, scribdSite) {
  const path = url.pathname.replace(/\/+$/, '');
  const id = scribdSite ? path.match(/\/(?:document|doc|read|presentation|embeds)\/(\d+)(?:\/|$)/)?.[1]
    : path.match(/\/(\d+)$/)?.[1];
  return url.origin.replace('://www.', '://') + (id ? '/id/' + id : path);
}

function trackPages(target, rootId, pageCount) {
  const start = performance.now();
  let stopped = false;
  let timer;
  let reading = 0;
  const bar = element('progress');
  element('transfer').hidden = false;
  function update(done, total) {
    const elapsed = (performance.now() - start) / 1000;
    bar.max = total || 1;
    bar.value = done;
    element('count').textContent = total ? `${done} / ${total} pages · ${Math.floor(100*done/total)}%` : 'Finding pages…';
    element('rate').textContent = done && elapsed > 0.1 ? (done/elapsed).toFixed(1) + ' pages/s' : '';
  }
  update(0, pageCount);
  async function poll() {
    try {
      const [state] = await chrome.scripting.executeScript({
        target, args:[rootId], func:id => {
          const data = document.getElementById(id)?.dataset;
          return {done:Number(data?.done)||0, total:Number(data?.total)||0, reading:Number(data?.reading)||0};
        }
      });
      const data = state?.result;
      if (!stopped && data?.total) {
        update(data.done, data.total);
        if (reading !== data.reading) {
          reading = data.reading;
          statusMessage(reading ? `Loading page ${reading} in the Studocu reader…` : 'Loading pages and images. Keep this popup open.');
        }
      }
    } catch { /* The export itself reports navigation errors. */ }
    if (!stopped) timer = setTimeout(poll, 300);
  }
  poll();
  return total => {
    stopped = true;
    clearTimeout(timer);
    if (total) update(total,total);
  };
}

async function init() {
  const {pageDelayMs} = await chrome.storage.local.get('pageDelayMs');
  if (Number.isInteger(pageDelayMs)) delay.value = pageDelayMs;
  if (!delay.validity.valid) delay.value = delay.defaultValue;
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  const url = new URL(tab?.url || 'about:blank');
  const isScribd = /(^|\.)scribd\.com$/.test(url.hostname);
  const isStudocu = /(^|\.)(studocu\.(com|id|vn)|studeersnel\.nl)$/.test(url.hostname);
  if (!/^https?:$/.test(url.protocol) || !(isScribd || isStudocu)) {
    statusMessage('Open a Studocu or Scribd document, then click the extension again.');
    return;
  }
  const target = {tabId:tab.id};
  const [info] = await chrome.scripting.executeScript({
    target, world:'MAIN', func:isScribd ? scribd : studocuInfo, args:[false]
  });
  const doc = info?.result;
  if (doc?.blocked) {
    statusMessage('Studocu has blocked access. The document must open in the reader before downloading.', true);
    return;
  }
  if (!doc) {
    statusMessage('Open a document and wait for the reader to load, then try again.');
    return;
  }
  if (info.documentId) target.documentIds = [info.documentId];
  element('site').textContent = isScribd ? 'Scribd' : 'Studocu';
  element('title').textContent = element('title').title = doc.title;
  element('pages').textContent = doc.pages ? doc.pages + (doc.pages === 1 ? ' page' : ' pages') : '';
  element('document').hidden = false;
  watermark.hidden = false;
  download.disabled = false;
  statusMessage('');

  async function checkTab() {
    const current = await chrome.tabs.get(tab.id);
    if (!current.url || documentKey(new URL(current.url), isScribd) !== documentKey(url, isScribd)) {
      throw new Error('Another document is open. Reopen the extension.');
    }
    return current;
  }

  async function cleanStudocu() {
    const [result] = await chrome.scripting.executeScript({target, world:'MAIN', func:studocuInfo, args:[true,markSelector]});
    if (result?.result?.blocked) throw new Error('Studocu blocked access to this document.');
    return result?.result?.count || 0;
  }

  async function prepareStudocu() {
    const currentUrl = (await checkTab()).url;
    const cookies = await chrome.cookies.getAll({url:currentUrl, name:'sd_docs'});
    if (!cookies.length) return {refreshed:false, count:await cleanStudocu()};
    statusMessage('Removing watermark and refreshing the document…');
    for (const cookie of cookies) {
      const details = {url:currentUrl, name:cookie.name, storeId:cookie.storeId};
      if (cookie.partitionKey) details.partitionKey = cookie.partitionKey;
      const removed = await chrome.cookies.remove(details);
      if (!removed) throw new Error('Could not remove the watermark cookie.');
    }
    // The old documentId becomes invalid on reload. Match the reader document across canonical URL changes.
    const previous = target.documentIds?.[0];
    await chrome.tabs.reload(tab.id, {bypassCache:true});
    const refreshedTarget = {tabId:tab.id};
    for (let i = 0; i < 120; i++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      const current = await chrome.tabs.get(tab.id);
      if (current.status !== 'complete') continue;
      if (!current.url) continue;
      await checkTab();
      const [fresh] = await chrome.scripting.executeScript({target:refreshedTarget, world:'MAIN', func:studocuInfo});
      if (!fresh?.result || (previous && previous === fresh.documentId)) continue;
      if (fresh.documentId) target.documentIds = [fresh.documentId];
      return {refreshed:true, count:await cleanStudocu()};
    }
    throw new Error('Studocu is still loading. Reopen the extension when the document is ready.');
  }

  async function run(action) {
    delay.disabled = watermark.disabled = download.disabled = true;
    element('transfer').hidden = true;
    statusMessage('');
    try {
      await checkTab();
      await action();
    } catch (err) {
      statusMessage(err.message || 'Reload the document and try again.', true);
    } finally {
      download.querySelector('span').textContent = 'Download PDF';
      delay.disabled = watermark.disabled = download.disabled = false;
    }
  }

  download.onclick = () => {
    if (!delay.reportValidity()) return;
    return run(exportDocument);
  };

  async function exportDocument() {
    download.querySelector('span').textContent = 'Preparing pages…';
    if (isStudocu) await prepareStudocu();
    statusMessage('Loading pages and images. Keep this popup open.');
    const rootId = isScribd ? 'scribd-print' : 'studotools-document-container';
    const stop = trackPages(target, rootId, doc.pages);
    let total;
    try {
      const ms = delay.valueAsNumber;
      const script = isScribd ? {func:scribd, args:[true,ms]} : {func:studocuDownload, args:[ms,markSelector]};
      const [response] = await chrome.scripting.executeScript({target, world:'MAIN', ...script});
      if (!response?.result?.ok) {
        throw new Error(response?.result?.error || 'Could not open this document.');
      }
      total = response.result.pages;
    } finally {
      stop(total);
    }
    statusMessage('Creating PDF. Keep this popup open.');
    download.querySelector('span').textContent = 'Creating PDF…';
    await saveDirect(target, checkTab, doc.title, rootId);
    statusMessage('PDF sent to your browser’s downloads.');
  }

  watermark.onclick = () => run(async () => {
    if (isScribd) {
      const [response] = await chrome.scripting.executeScript({target, world:'MAIN', func:scribd, args:['clean']});
      if (!response?.result) throw new Error('Could not access the Scribd reader.');
      statusMessage(response.result.count ? 'Watermark overlays hidden until reload.' :
        'No separate watermark found. Marks inside images cannot be removed.');
      return;
    }
    const {refreshed, count} = await prepareStudocu();
    if (count) statusMessage('Watermark overlays hidden until reload.');
    else if (refreshed) statusMessage('Cookie removed and document refreshed.');
    else statusMessage('No separate watermark found. Marks inside images cannot be removed.');
  });
}

init().catch(() => statusMessage('Could not read this tab. Reload the document and try again.', true));
