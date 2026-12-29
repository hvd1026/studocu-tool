// Run with Node and Playwright installed, from the extension directory.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => {
      const n = route.request().url().match(/pages\/(\d+)-/)?.[1];
      const html = '<div class="newpage"><div class="text_layer">Page ' + n + '</div></div>';
      return route.fulfill({ contentType: 'text/html', headers: {'Access-Control-Allow-Origin':'*'},
        body: n ? 'window.page' + n + '_callback(' + JSON.stringify([html]) + ');'
          : '<title>Example | Scribd</title><style>.text_layer{transform:scale(.2)}</style><div data-e2e="total-pages">/ 2</div>' });
    });
    await page.goto('https://www.scribd.com/document/123/example');
    await page.addScriptTag({path:'scribd.js'});
    await page.evaluate(() => {
      window.docManager = { pages: [2,1,2].map(n => ({
        contentUrl: 'https://html.scribdassets.com/abc/pages/' + n + '-def.jsonp'
      })) };
      window.print = () => { throw Error('Unexpected print dialog'); };
    });
    const sheets = () => page.evaluate(() => {
      const root = document.querySelector('#scribd-print');
      const result = [...root.querySelectorAll('.text_layer')]
        .map(el => [el.textContent, getComputedStyle(el).zoom]);
      root.remove();
      return result;
    });
    assert.deepEqual(await page.evaluate(() => scribd(false)), {title:'Example',pages:2});
    assert.deepEqual(await page.evaluate(() => scribd(true)), {ok:true,pages:2});
    assert.deepEqual(await sheets(), [['Page 1','0.2'],['Page 2','0.2']]);
    assert.equal(await page.locator('#scribd-print').count(), 0);
    assert.equal(await page.title(), 'Example | Scribd');
    await page.evaluate(() => docManager.pages.splice(1,1));
    assert.ok((await page.evaluate(() => scribd(true))).error);
    // First page is embedded, second is a CDN page. No URL for page 1.
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<div class="newpage" id="page1" style="transform:scale(.5)"><div class="text_layer">Page 1<span class="watermark">mark</span></div></div>');
      docManager.pages.push({pageNum:1, contentUrl:null});
    });
    assert.deepEqual(await page.evaluate(() => scribd(true)), {ok:true,pages:2});
    assert.deepEqual(await sheets(), [['Page 1','0.2'],['Page 2','0.2']]);
    assert.equal(await page.locator('#page1 .watermark').count(), 1);
    assert.deepEqual(await page.evaluate(() => scribd('clean')), {count:1});
    assert.equal(await page.locator('#page1 .watermark').isVisible(), false);
    assert.equal(await page.locator('#page1 .text_layer').isVisible(), true);
  } finally { await browser.close(); }
})();
