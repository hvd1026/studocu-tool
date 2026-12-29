async function openPrintDialog(target, checkTab, title, rootId, jobId, signal) {
  const tab = await checkTab();
  if (!tab.active) throw new Error('Return to the document tab and start again to open Print.');
  signal.throwIfAborted();
  const [print] = await chrome.scripting.executeScript({
    target, args:[title,rootId,jobId], func:(title,id,job) => {
      if (document.getElementById(id)?.dataset.job !== job) return false;
      const original = document.title;
      let opened = false;
      const onPrint = () => { opened = true; };
      window.addEventListener('beforeprint', onPrint);
      try {
        document.title = title;
        window.print();
        return opened;
      } finally {
        window.removeEventListener('beforeprint', onPrint);
        document.title = original;
      }
    }
  });
  if (!print?.result) throw new Error('Chrome could not open Print for this reader.');
  return 'Print dialog closed.';
}
