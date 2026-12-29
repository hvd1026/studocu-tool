const {chromium} = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    for (const site of ['studocu','scribd']) {
      const page = await browser.newPage();
      const reader = 'https://www.' + site + '.com/document/123/test';
      let status = 200;
      const starts = [];
      await page.route('**/*', route => {
        if (route.request().url() === reader) return route.fulfill({contentType:'text/html',body:'<body></body>'});
        starts.push(Date.now());
        const html = '<div class="newpage">Page</div>';
        return route.fulfill({status,headers:{'Access-Control-Allow-Origin':'*'},
          body:site==='studocu' ? html : 'callback('+JSON.stringify([html])+');'});
      });
      await page.goto(reader);
      await page.addScriptTag({path:'scribd.js'});
      await page.evaluate(() => {
        window.docManager = {pages:[1,2,3].map(n=>({contentUrl:'https://html.scribdassets.com/abc/pages/'+n+'-def.jsonp'}))};
        window.__NEXT_DATA__ = {props:{pageProps:{
          documentAccess:{url:'https://doc-assets.studocu.com/',objectKey:'doc/'},
          pageDataList:[1,2,3].map(pageNumber=>({pageNumber}))
        }}};
      });
      await page.addScriptTag({path:'download.js'});
      const run = (ms = 200) => page.evaluate(({site,ms}) =>
        site==='studocu' ? studocuDownload(ms) : scribd(true,ms), {site,ms});
      assert.equal((await run()).ok,true);
      assert.equal(starts.length,3);
      console.log(site,starts.slice(1).map((t,i)=>t-starts[i]));
      assert.ok(starts.slice(1).every((t,i)=>t-starts[i]>=180));
      await page.evaluate(()=>document.querySelector('#scribd-print,#studotools-document-container').remove());
      starts.length=0;
      assert.equal((await run(350)).ok,true);
      assert.ok(starts.slice(1).every((t,i)=>t-starts[i]>=330));
      await page.evaluate(()=>document.querySelector('#scribd-print,#studotools-document-container').remove());
      for (status of site==='scribd' ? [429,403] : [429]) {
        starts.length=0;
        assert.match((await run()).error,new RegExp(status));
        assert.equal(starts.length,1);
      }
      await page.close();
    }
  } finally { await browser.close(); }
})();
