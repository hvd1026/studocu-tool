importScripts('download.js','scribd.js','print.js');

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});

const jobs = new Map();
const storageKey = id => 'export-' + id;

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

async function inspect(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const url = new URL(tab?.url || 'about:blank');
  const isScribd = /(^|\.)scribd\.com$/.test(url.hostname);
  const isStudocu = /(^|\.)(studocu\.(com|id|vn)|studeersnel\.nl)$/.test(url.hostname);
  if (!/^https?:$/.test(url.protocol) || !(isScribd || isStudocu)) {
    throw new Error('Open a Studocu or Scribd document, then click the extension again.');
  }
  const target = {tabId:tab.id};
  const [info] = await chrome.scripting.executeScript({
    target, world:'MAIN', func:isScribd ? scribd : studocuInfo, args:[false]
  });
  const doc = info?.result;
  if (doc?.blocked) {
    throw new Error('Studocu has blocked access. Open the document in the reader first.');
  }
  if (!doc) {
    throw new Error('Open a document and wait for the reader to load, then try again.');
  }
  if (info.documentId) target.documentIds = [info.documentId];
  return {tab,url,target,isScribd,doc, key:documentKey(url,isScribd)};
}

async function execute(task, context) {
  const {tab,target,url,doc,isScribd} = context;
  const {state,controller} = task;
  const {signal} = controller;
  const job = {id:state.id};
  const rootId = isScribd ? 'scribd-print' : 'studotools-document-container';
  const statusMessage = text => {state.message = text;};
  let polling = false;

  async function watch() {
    if (polling || signal.aborted) return;
    polling = true;
    try {
      if (state.phase === 'preparing') return;
      await checkTab();
      if (state.phase !== 'loading') return;
      const [progress] = await chrome.scripting.executeScript({
        target, args:[rootId,job.id], func:(id,jobId) => {
          const data = document.getElementById(id)?.dataset;
          if (data?.job !== jobId) return null;
          return {done:+data.done || 0, total:+data.total || 0, reading:+data.reading || 0};
        }
      });
      if (state.phase === 'loading' && progress?.result && !signal.aborted) {
        Object.assign(state,progress.result);
      }
    } catch (error) {
      if (state.active) controller.abort(error);
    } finally { polling = false; }
  }

  async function cleanup() {
    await chrome.scripting.executeScript({
      target, args:[rootId,job.id], world:'MAIN', func:(id,jobId) => {
        document.dispatchEvent(new Event('stop-export-' + jobId));
        const root = document.getElementById(id);
        if (root?.dataset.job === jobId) root.remove();
      }
    }).catch(()=>{});
  }

  async function checkTab() {
    signal.throwIfAborted();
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
      signal.throwIfAborted();
      const details = {url:currentUrl, name:cookie.name, storeId:cookie.storeId};
      if (cookie.partitionKey) details.partitionKey = cookie.partitionKey;
      const removed = await chrome.cookies.remove(details);
      if (!removed) throw new Error('Could not remove the watermark cookie.');
    }
    // The old documentId becomes invalid on reload. Match the reader document across canonical URL changes.
    const previous = target.documentIds?.[0];
    signal.throwIfAborted();
    await chrome.tabs.reload(tab.id, {bypassCache:true});
    const refreshedTarget = {tabId:tab.id};
    for (let i = 0; i < 120; i++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      signal.throwIfAborted();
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

  async function clean() {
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
  }

  async function exportDocument() {
    if (!isScribd) await prepareStudocu();
    await checkTab();
    state.started = Date.now();
    for (;;) {
      signal.throwIfAborted();
      state.phase = 'loading';
      state.message = 'Loading pages and images…';
      const script = isScribd ? {func:scribd,args:[true,state.delay,job]} :
        {func:studocuDownload,args:[state.delay,markSelector,job]};
      const [response] = await chrome.scripting.executeScript({target,world:'MAIN',...script});
      signal.throwIfAborted();
      const result = response?.result;
      if (result?.ok) {
        state.done = state.total = result.pages;
        break;
      }
      if (!result?.pending) throw new Error(result?.error || 'Could not open this document.');
      job.page = result.pending;
      state.phase = 'choice';
      state.done = job.page-1;
      state.total = result.pages;
      state.message = `Page ${job.page} of ${result.pages} could not be verified. ${result.reason || ''} Retry or keep its position blank.`;
      const paused = Date.now();
      state.paused = paused;
      job.keep = await new Promise((resolve,reject) => {
        const timeout = setTimeout(() => reject(new Error('Download expired. Start again.')),300000);
        task.choose = value => { clearTimeout(timeout); resolve(value); };
      });
      delete task.choose;
      delete state.paused;
      state.started += Date.now()-paused;
      await checkTab();
    }
    state.ended = Date.now();
    state.phase = 'waiting';
    state.message = 'Return to this document tab to open Print.';
    const deadline = Date.now() + 290000;
    while (!(await checkTab()).active) {
      if (Date.now() >= deadline) throw new Error('Print preview expired. Start again.');
      await new Promise(resolve => setTimeout(resolve,500));
    }
    state.phase = 'print';
    state.message = [
      '1. Under Destination, select “Save as PDF”.',
      '2. Set Pages to “All”',
      '3. Click “Save”'
    ].join('\n');
    state.message = await openPrintDialog(target,checkTab,doc.title,rootId,job.id,signal);
  }

  // Progress polling also keeps MV3 active while the sidebar is closed.
  const timer = setInterval(watch,500);
  signal.addEventListener('abort', () => {
    task.choose?.(false);
    cleanup();
  }, {once:true});
  try {
    await checkTab();
    if (state.manual) await clean();
    else await exportDocument();
    state.phase = 'complete';
  } catch (error) {
    const failure = signal.aborted ? signal.reason : error;
    state.phase = failure?.name === 'AbortError' && signal.aborted ? 'cancelled' : 'error';
    state.message = state.phase === 'cancelled' ? 'Download stopped.' : failure.message;
  } finally {
    clearInterval(timer);
    if (!state.manual) await cleanup();
    state.ended ??= Date.now();
    state.active = false;
    if (jobs.get(tab.id) === task) {
      await chrome.storage.session.set({[storageKey(tab.id)]:state});
      if (jobs.get(tab.id) === task) jobs.delete(tab.id);
    }
  }
}

async function handle({type,tabId,key,id,delay,windowId}) {
  if (type === 'list') {
    return [...jobs.entries()].filter(([,job]) => job.windowId === windowId && !job.state.manual)
      .map(([tabId,job]) => ({tabId,title:job.state.title,done:job.state.done,total:job.state.total,phase:job.state.phase}));
  }
  const current = jobs.get(tabId);
  if (current) {
    if (type === 'stop' && current.state.id === id && current.state.active && !current.controller.signal.aborted) {
      current.state.phase = 'stopping';
      current.state.message = 'Stopping download…';
      current.controller.abort();
    }
    if ((type === 'keep' || type === 'retry') && current.state.id === id) {
      current.choose?.(type === 'keep');
    }
    return current.state;
  }
  if (type === 'state') {
    const saved = (await chrome.storage.session.get(storageKey(tabId)))[storageKey(tabId)];
    if (saved) {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url && documentKey(new URL(tab.url),saved.isScribd) === saved.key) return saved;
    }
  }
  const context = await inspect(tabId);
  const {doc,isScribd} = context;
  const state = {key:context.key,isScribd,title:doc.title,total:doc.pages,done:0,active:false,phase:'ready',message:''};
  if (!['start','clean'].includes(type)) return state;
  if (key !== state.key) throw new Error('Another document is open. Reopen the extension.');
  if (jobs.has(tabId)) return jobs.get(tabId).state;
  if (!Number.isInteger(delay) || delay < 0 || delay > 60000) throw new Error('Invalid page delay.');
  Object.assign(state,{active:true,id:crypto.randomUUID(),manual:type==='clean',delay,phase:'preparing',message:'Preparing document…'});
  const task = {state,windowId:context.tab.windowId,controller:new AbortController()};
  jobs.set(tabId,task);
  execute(task,context);
  return state;
}

chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (sender.url !== chrome.runtime.getURL('sidebar.html')) return;
  handle(message).then(respond,error=>respond({error:error.message}));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  const task = jobs.get(tabId);
  jobs.delete(tabId);
  task?.controller.abort();
  chrome.storage.session.remove(storageKey(tabId));
});
