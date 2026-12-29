const element = id => document.getElementById(id);
const download = element('download');
const watermark = element('watermark');
const theme = element('theme');
const statusEl = element('status');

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

function studocuInfo() {
  const props = window.__NEXT_DATA__?.props?.pageProps;
  if (!props?.pageDataList?.length) return null;
  return {title:props.seoData?.originalTitle || document.title, pages:props.pageDataList.length};
}

async function init() {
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
  if (!doc) {
    statusMessage('Open a document and wait for the reader to load, then try again.');
    return;
  }
  if (info.documentId) target.documentIds = [info.documentId];
  element('site').textContent = isScribd ? 'Scribd' : 'Studocu';
  element('title').textContent = element('title').title = doc.title;
  element('pages').textContent = doc.pages ? doc.pages + (doc.pages === 1 ? ' page' : ' pages') : '';
  element('document').hidden = false;
  watermark.hidden = !isStudocu;
  download.disabled = false;
  statusMessage('');

  async function prepareStudocu() {
    const cookies = await chrome.cookies.getAll({url:tab.url, name:'sd_docs'});
    if (!cookies.length) return false;
    statusMessage('Removing watermark and refreshing the document…');
    for (const cookie of cookies) {
      const removed = await chrome.cookies.remove({url:tab.url, name:cookie.name, storeId:cookie.storeId});
      if (!removed) throw new Error('Could not remove the watermark cookie.');
    }
    // The old documentId becomes invalid on reload. Never inject into a different URL.
    const previous = target.documentIds?.[0];
    await chrome.tabs.reload(tab.id);
    delete target.documentIds;
    for (let i = 0; i < 120; i++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      const current = await chrome.tabs.get(tab.id);
      if (current.status !== 'complete') continue;
      if (current.url !== tab.url) throw new Error('Tab changed. Reopen the extension.');
      const [fresh] = await chrome.scripting.executeScript({target, world:'MAIN', func:studocuInfo});
      if (!fresh?.result || (previous && previous === fresh.documentId)) continue;
      if (fresh.documentId) target.documentIds = [fresh.documentId];
      return true;
    }
    throw new Error('Studocu is still loading. Reopen the extension when the document is ready.');
  }

  async function run(action) {
    watermark.disabled = download.disabled = true;
    statusMessage('');
    try {
      if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('Tab changed. Reopen the extension.');
      await action();
    } catch (err) {
      statusMessage(err.message || 'Reload the document and try again.', true);
    } finally {
      download.querySelector('span').textContent = 'Save as PDF';
      watermark.disabled = download.disabled = false;
    }
  }

  download.onclick = () => run(async () => {
    download.querySelector('span').textContent = 'Preparing pages…';
    if (isStudocu) await prepareStudocu();
    statusMessage('Loading all pages and images…');
    const script = isScribd ? {func:scribd, args:[true]} : {files:['download.js']};
    const [response] = await chrome.scripting.executeScript({target, world:'MAIN', ...script});
    if (!response?.result?.ok) {
      throw new Error(response?.result?.error || 'Could not open this document.');
    }
    statusMessage('Choose “Save as PDF” in the print dialog.');
  });

  if (isStudocu) watermark.onclick = () => run(async () => {
    const refreshed = await prepareStudocu();
    statusMessage(refreshed ? 'Document refreshed.' : 'No watermark cookie found.');
  });
}

init().catch(() => statusMessage('Could not read this tab. Reload the document and try again.', true));
