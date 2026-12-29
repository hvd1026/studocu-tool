async function saveDirect(target, checkTab, title, rootId) {
  const debuggee = {tabId:target.tabId};
  const send = (method, params) => chrome.debugger.sendCommand(debuggee, method, params);
  let attached = false;
  let stream;
  async function checkDocument() {
    await checkTab();
    const [state] = await chrome.scripting.executeScript({
      target, args:[rootId],
      func:id => !!document.getElementById(id)
    });
    if (!state?.result) throw new Error('Document changed. Please reopen the extension.');
  }
  try {
    await checkDocument();
    await chrome.debugger.attach(debuggee, '1.3');
    attached = true;
    await checkDocument();
    const pdf = await send('Page.printToPDF', {
      transferMode:'ReturnAsStream', preferCSSPageSize:true, printBackground:true,
      displayHeaderFooter:false, marginTop:0, marginBottom:0, marginLeft:0, marginRight:0
    });
    stream = pdf.stream;
    if (!stream) throw new Error('The browser did not return a PDF stream.');
    const chunks = [];
    for (;;) {
      const {data, base64Encoded, eof} = await send('IO.read', {handle:stream, size:1048576});
      if (data) {
        const bytes = base64Encoded ? atob(data) : data;
        const chunk = new Uint8Array(bytes.length);
        for (let i=0; i<bytes.length; i++) chunk[i]=bytes.charCodeAt(i);
        chunks.push(chunk);
      }
      if (eof) break;
    }
    await checkDocument();
    const blob = new Blob(chunks, {type:'application/pdf'});
    if (await blob.slice(0,5).text() !== '%PDF-') throw new Error('Invalid PDF output.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const name = title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/\.pdf$/i,'').trim();
    a.download = ([...name].slice(0,60).join('') || 'Document') + '.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } finally {
    if (stream) await send('IO.close',{handle:stream}).catch(()=>{});
    if (attached) await chrome.debugger.detach(debuggee).catch(()=>{});
    await chrome.scripting.executeScript({
      target, args:[rootId], func:id => document.getElementById(id)?.remove()
    }).catch(()=>{});
  }
}
