// Run from the repository root with Playwright and Chromium installed.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloader-test-'));
  for (const file of ['icons','manifest.json','background.js','sidebar.js','sidebar.html','sidebar.css','download.js','scribd.js','print.js']) {
    fs.cpSync(file, path.join(dir, file), {recursive:true});
  }
  const context = await chromium.launchPersistentContext('', {
    channel:'chromium', acceptDownloads:false,
    args:['--disable-extensions-except='+dir, '--load-extension='+dir]
  });
  try {
    const page = context.pages()[0];
    await page.goto('chrome://extensions');
    const id = await page.evaluate(() => document.querySelector('extensions-manager').shadowRoot
      .querySelector('extensions-item-list').shadowRoot.querySelector('extensions-item').id);
    let sidebar = await context.newPage();
    async function reopen() {
      if (!sidebar.isClosed()) await sidebar.close();
      sidebar = await context.newPage();
      await page.bringToFront();
      await sidebar.goto('chrome-extension://' + id + '/sidebar.html');
      await sidebar.waitForSelector('#delay',{timeout:5000});
    }
    await page.addInitScript(() => {
      window.printedSheets = [];
      window.addEventListener('beforeprint', () => {
        const sheets = document.querySelectorAll('#scribd-print > div, #studotools-document-container .studocu-sheet');
        window.printedSheets.push([...sheets].map(sheet => sheet.textContent.trim()));
      });
    });
    async function waitForPrint(click) {
      const title = await page.title();
      await click();
      await sidebar.waitForFunction(() => !document.querySelector('#download').disabled, null, {timeout:15000});
      assert.match(await sidebar.innerText('#status'), /Print dialog closed/);
      assert.equal(await page.title(),title);
      return page.evaluate(() => window.printedSheets);
    }
    const studocu = 'https://www.studocu.vn/vn/document/course/old-name/152117826?sid=example';
    await context.addCookies([{name:'sd_docs', value:'test', url:studocu}]);
    let loads = 0;
    await context.route('https://www.studocu.vn/**', route => {
      loads++;
      return route.fulfill({contentType:'text/html', body:`
        <style>@media print {.pc {display:none!important}}</style>
        <div data-page-index="0"><div class="page-content">
        <img class="bi" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='800'/%3E">
        </div></div>
        <script>
        if (!document.cookie) history.replaceState(null,'','/vn/document/course/new-name/152117826/#page=1');
        window.__NEXT_DATA__={props:{pageProps:{seoData:{originalTitle:'Studocu'},documentAccess:{signedQueryParams:{}},
          pageDataList:[1,2].map(pageNumber=>({pageNumber,pageHtmlWrapper:'<div style="height:800px">',pageHtml:'<div class="watermarkContainer"><div class="pc">Page '+pageNumber+'<span class="Watermark_overlay">stamp</span></div></div>'}))}}};
        </script>`});
    });
    const scribd = 'https://www.scribd.com/document/321/test';
    await context.route(scribd, route => route.fulfill({contentType:'text/html',body:`
      <title>Scribd example</title><div data-e2e="total-pages">2</div>
      <div class="newpage" id="page1"><div class="text_layer">Page 1<span class="watermark">mark</span></div></div>
      <div class="newpage" id="page2"><div class="text_layer">Page 2</div></div>`}));
    for (const url of [studocu, scribd]) {
      await page.bringToFront();
      await page.goto(url);
      await sidebar.goto('chrome-extension://' + id + '/sidebar.html');
      await sidebar.waitForSelector('#delay');
      assert.equal(await sidebar.inputValue('#delay'), url === studocu ? '200' : '315');
      if (url === studocu) await sidebar.fill('#delay', '315');
      await sidebar.click('#watermark', {timeout:5000});
      await sidebar.waitForFunction(() => !document.querySelector('#download').disabled);
      if (url === studocu) {
        assert.equal(loads, 2);
        assert.match(await sidebar.locator('#status').innerText(), /refreshed/);
        assert.equal((await context.cookies(studocu)).length, 0);
        await page.evaluate(() => {
          document.querySelector('.page-content').insertAdjacentHTML('beforeend','<span class="watermark">mark</span>');
          document.getElementById('studotools-hide-marks').remove();
        });
        await sidebar.click('#watermark');
        await sidebar.waitForFunction(() => !document.querySelector('#download').disabled);
        assert.equal(await page.locator('.watermark').isVisible(), false);
        assert.equal(loads, 2);
      } else {
        assert.equal(await page.locator('.watermark').isVisible(), false);
      }
      // Close the sidebar during a long delay. Reopen and cancel without
      // waiting for the delay or allowing a partial download.
      await sidebar.fill('#delay','60000');
      await sidebar.click('#download');
      await sidebar.waitForFunction(()=>document.querySelector('#progress').value===1,null,{timeout:5000});
      const other = await context.newPage();
      await other.bringToFront();
      await sidebar.waitForSelector('#job-list button',{timeout:5000});
      assert.equal(await sidebar.isVisible('#stop'),false);
      await sidebar.click('#job-list button');
      await sidebar.waitForSelector('#stop',{timeout:5000});
      await other.close();
      await reopen();
      assert.equal(await sidebar.isVisible('#stop'),true);
      assert.equal(await sidebar.inputValue('#delay'),'60000');
      assert.match(await sidebar.innerText('#count'),/1 \/ 2 pages/);
      await sidebar.click('#stop');
      await sidebar.waitForFunction(()=>document.querySelector('#status').innerText==='Download stopped.',null,{timeout:5000});
      assert.equal(await page.locator('#scribd-print,#studotools-document-container').count(),0);
      assert.equal(await sidebar.isEnabled('#download'),true);
      await sidebar.fill('#delay','315');
      assert.deepEqual(await page.evaluate(()=>window.printedSheets),[]);
      assert.equal(await sidebar.innerText('#download'),'Print / Save PDF');
      const printed = await waitForPrint(async () => {
        await sidebar.click('#download');
        await sidebar.waitForSelector('#stop');
        await sidebar.close();
        await page.waitForTimeout(1500);
        await reopen();
      });
      assert.deepEqual(printed, [['Page 1','Page 2']]);
      await sidebar.waitForFunction(() => !document.querySelector('#download').disabled);
      assert.match(await sidebar.locator('#count').textContent(), /2 \/ 2 pages · 100%/);
      assert.equal(await page.locator('#scribd-print,#studotools-document-container').count(), 0);
      await page.evaluate(() => history.pushState(null,'','/document/999/other'));
      await sidebar.waitForFunction(() => document.querySelector('#status').textContent === '' && document.querySelector('#transfer').hidden,null,{timeout:5000});
    }
    // Verify automatic blank recognition, a page-only retry and an explicit
    // placeholder in the same PDF, including text after both empty pages.
    for (const site of ['studocu','scribd']) {
      const requests = [];
      const url = 'https://www.' + site + '.com/document/555/test';
      await context.route(url, route => route.fulfill({contentType:'text/html', body:`
        <title>Blank pages</title><div data-e2e="total-pages">5</div>
        <script>
          const numbers = [1,2,3,4,5];
          window.docManager = {pages:numbers.map(n=>({contentUrl:'https://html.scribdassets.com/test/pages/'+n+'-abc.jsonp'}))};
          window.__NEXT_DATA__ = {props:{pageProps:{
            documentAccess:{url:'https://doc-assets.studocu.com/',objectKey:'test/'},
            pageDataList:numbers.map(pageNumber=>({pageNumber,pageHtmlWrapper:'<div class="pf">'}))
          }}};
        </script>`}));
      const assets = site === 'studocu' ? 'https://doc-assets.studocu.com/**' : 'https://html.scribdassets.com/**';
      await context.route(assets, route => {
        const n = Number(route.request().url().match(/\/(\d+)[.-]/)[1]);
        const fail = n === 4 || (n === 3 && !requests.includes(n));
        requests.push(n);
        const content = n === 2 ? '' : 'Page ' + n;
        const html = '<div class="'+(site==='studocu'?'pc':'newpage')+'">'+content+'</div>';
        return route.fulfill({status:fail?403:200, headers:{'Access-Control-Allow-Origin':'*'},
          body:fail ? '' : site==='studocu' ? html : 'callback('+JSON.stringify([html])+');'});
      });
      await page.bringToFront();
      await page.goto(url);
      await sidebar.goto('chrome-extension://' + id + '/sidebar.html');
      await sidebar.fill('#delay','0');
      await sidebar.click('#download');
      await sidebar.waitForSelector('#retry',{timeout:5000});
      await reopen();
      assert.match(await sidebar.innerText('#status'), /Page 3 of 5/);
      assert.equal(await sidebar.isVisible('#retry'),true);
      await sidebar.click('#retry');
      await sidebar.waitForFunction(()=>document.querySelector('#status').innerText.includes('Page 4 of 5'),null,{timeout:5000});
      const printed = await waitForPrint(()=>sidebar.click('#keep'));
      assert.deepEqual(printed, [['Page 1','','Page 3','','Page 5']]);
      assert.deepEqual(requests,[1,2,3,3,4,5]);
      await sidebar.waitForFunction(()=>!document.querySelector('#download').disabled);
      assert.equal(await page.locator('#scribd-print,#studotools-document-container').count(),0);
    }
  } finally {
    await context.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
})();
