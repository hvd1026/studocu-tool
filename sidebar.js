const element = id => document.getElementById(id);
const download = element('download');
const watermark = element('watermark');
const theme = element('theme');
const statusEl = element('status');
const delay = element('delay');

delay.oninput = () => {
  if (delay.validity.valid) {
    preferredDelay = delay.value;
    chrome.storage.local.set({pageDelayMs:delay.valueAsNumber});
  }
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

const stopButton = element('stop');
let tabId;
let windowId;
let preferredDelay = delay.value;
let state;
let timer;
let request = 0;

function render(next) {
  state = next;
  const {active,phase,done,total,started,paused,ended,manual} = state;
  const exporting = active && !manual;
  element('site').textContent = state.isScribd ? 'Scribd' : 'Studocu';
  element('title').textContent = element('title').title = state.title;
  element('pages').textContent = total ? total + (total === 1 ? ' page' : ' pages') : '';
  element('document').hidden = false;
  if (active) delay.value = state.delay;
  delay.disabled = download.disabled = watermark.disabled = active;
  download.hidden = watermark.hidden = exporting;
  stopButton.hidden = !exporting || phase === 'print';
  stopButton.disabled = phase === 'stopping';
  element('resolve').hidden = phase !== 'choice';
  element('transfer').hidden = !started;
  if (started) {
    const seconds = ((ended || paused || Date.now()) - started) / 1000;
    element('progress').max = total || 1;
    element('progress').value = done;
    element('count').textContent = total ? `${done} / ${total} pages · ${Math.floor(100*done/total)}%` : 'Finding pages…';
    element('rate').textContent = done && seconds > 0.1 ? (done/seconds).toFixed(1) + ' pages/s' : '';
  }
  const reading = phase === 'loading' && state.reading;
  statusMessage(reading ? `Loading page ${reading} in the Studocu reader…` : state.message,
    phase === 'error' || phase === 'choice');
}

async function command(type) {
  clearTimeout(timer);
  const version = ++request;
  if (type === 'start' || type === 'clean') download.disabled = watermark.disabled = true;
  if (type === 'stop') stopButton.disabled = true;
  try {
    const next = await chrome.runtime.sendMessage({
      type,tabId,key:state?.key,id:state?.id,delay:delay.valueAsNumber
    });
    if (version !== request) return;
    if (next.error) throw new Error(next.error);
    render(next);
    if (next.active) timer = setTimeout(() => command('state'),350);
  } catch (error) {
    if (version !== request) return;
    if (state) render(state);
    else download.hidden = true;
    statusMessage(error.message,true);
  }
}

async function listDownloads() {
  const jobs = await chrome.runtime.sendMessage({type:'list',windowId});
  const others = jobs.filter(job => job.tabId !== tabId);
  element('other-jobs').hidden = !others.length;
  const list = element('job-list');
  for (const item of [...list.children]) {
    if (!others.some(job => job.tabId === Number(item.dataset.tab))) item.remove();
  }
  for (const job of others) {
    let row = list.querySelector(`[data-tab="${job.tabId}"]`);
    if (!row) {
      row = document.createElement('button');
      row.dataset.tab = job.tabId;
      row.append(document.createElement('span'), document.createElement('small'));
      row.onclick = () => chrome.tabs.update(job.tabId,{active:true}).catch(listDownloads);
      list.append(row);
    }
    row.title = row.firstChild.textContent = job.title;
    row.lastChild.textContent = job.phase === 'choice' ? 'Review page' :
      job.phase === 'waiting' ? 'Open Print' : job.phase === 'print' ? 'Printing' : `${job.done} / ${job.total}`;
  }
}

function selectTab(id) {
  ++request;
  clearTimeout(timer);
  tabId = id;
  state = null;
  delay.value = preferredDelay;
  for (const name of ['document','transfer','resolve','watermark','download','stop']) element(name).hidden = true;
  statusMessage('Checking this tab…');
  command('state');
  listDownloads();
}

async function init() {
  const {pageDelayMs} = await chrome.storage.local.get('pageDelayMs');
  if (Number.isInteger(pageDelayMs)) delay.value = pageDelayMs;
  if (!delay.validity.valid) delay.value = delay.defaultValue;
  preferredDelay = delay.value;
  windowId = (await chrome.windows.getCurrent()).id;
  download.onclick = () => { if (delay.reportValidity()) command('start'); };
  watermark.onclick = () => command('clean');
  stopButton.onclick = () => command('stop');
  element('retry').onclick = () => command('retry');
  element('keep').onclick = () => command('keep');
  chrome.tabs.onActivated.addListener(info => {
    if (info.windowId === windowId) selectTab(info.tabId);
  });
  chrome.tabs.onUpdated.addListener((id,change) => {
    if (id !== tabId || state?.active) return;
    if (change.url || change.status === 'complete') selectTab(id);
  });
  const [tab] = await chrome.tabs.query({active:true,windowId});
  if (tab) selectTab(tab.id);
  setInterval(listDownloads, 1000);
}
init().catch(() => statusMessage('Could not read this tab. Reload the document and try again.',true));
