// Run from the repository root with Playwright and Chromium installed.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloader-test-'));
  for (const file of ['icons','manifest.json','popup.js','popup.html','popup.css','download.js','scribd.js','pdf.js']) {
    fs.cpSync(file, path.join(dir, file), {recursive:true});
  }
  // Opening popup.html as a tab does not grant activeTab. Only the fixture gets this permission.
  const manifest = require(path.join(dir,'manifest.json'));
  manifest.host_permissions.push('https://www.scribd.com/*');
  fs.writeFileSync(path.join(dir,'manifest.json'), JSON.stringify(manifest));
  const context = await chromium.launchPersistentContext('', {
    channel:'chromium', acceptDownloads:true,
    args:['--disable-extensions-except='+dir, '--load-extension='+dir]
  });
  try {
    const page = context.pages()[0];
    await page.goto('chrome://extensions');
    const id = await page.evaluate(() => document.querySelector('extensions-manager').shadowRoot
      .querySelector('extensions-item-list').shadowRoot.querySelector('extensions-item').id);
    const popup = await context.newPage();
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
        window.print=()=>{throw Error('Unexpected print dialog')};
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
      await popup.goto('chrome-extension://' + id + '/popup.html');
      await popup.waitForSelector('#delay');
      assert.equal(await popup.inputValue('#delay'), url === studocu ? '200' : '315');
      if (url === studocu) await popup.fill('#delay', '315');
      await popup.click('#watermark', {timeout:5000});
      await popup.waitForFunction(() => !document.querySelector('#download').disabled);
      if (url === studocu) {
        assert.equal(loads, 2);
        assert.match(await popup.locator('#status').innerText(), /refreshed/);
        assert.equal((await context.cookies(studocu)).length, 0);
        await page.evaluate(() => {
          document.querySelector('.page-content').insertAdjacentHTML('beforeend','<span class="watermark">mark</span>');
          document.getElementById('studotools-hide-marks').remove();
        });
        await popup.click('#watermark');
        await popup.waitForFunction(() => !document.querySelector('#download').disabled);
        assert.equal(await page.locator('.watermark').isVisible(), false);
        assert.equal(loads, 2);
      } else {
        assert.equal(await page.locator('.watermark').isVisible(), false);
      }
      const [file] = await Promise.all([popup.waitForEvent('download',{timeout:10000}), popup.click('#download')]);
      assert.match(file.suggestedFilename(), /\.pdf$/);
      assert.equal(fs.readFileSync(await file.path()).subarray(0,5).toString(), '%PDF-');
      const text = execFileSync('pdftotext',[await file.path(),'-'],{encoding:'utf8'});
      assert.deepEqual(text.trimEnd().split('\f').map(s=>s.trim()), ['Page 1','Page 2']);
      await popup.waitForFunction(() => !document.querySelector('#download').disabled);
      assert.match(await popup.locator('#count').textContent(), /2 \/ 2 pages · 100%/);
      assert.equal(await page.locator('#scribd-print,#studotools-document-container').count(), 0);
      await page.evaluate(() => history.pushState(null,'','/document/999/other'));
      await popup.click('#watermark');
      await popup.waitForFunction(() => document.querySelector('#status').classList.contains('error'));
      assert.match(await popup.locator('#status').textContent(), /Another document/);
    }
  } finally {
    await context.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
})();
