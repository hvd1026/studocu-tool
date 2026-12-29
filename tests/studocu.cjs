const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const script = readFileSync('download.js', 'utf8') + '\nstudocuDownload(0)';
    await page.route('https://www.studocu.com/**', route => route.fulfill({ contentType:'text/html', body:'<body></body>' }));
    await page.goto('https://www.studocu.com/test');
    await page.setContent(`<div data-page-index="0"><div class="page-content">
      <img class="bi" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='150'/%3E">
    </div></div>`);
    await page.evaluate(() => {
      window.__NEXT_DATA__ = {props:{pageProps:{
        seoData:{originalTitle:'Example'},
        documentAccess:{signedQueryParams:{}},
        pageDataList:[2,1].map(pageNumber => ({
          pageNumber, pageHtmlWrapper:'<div>', pageHtml:pageNumber+'<span class="watermark">stamp</span>'
        }))
      }}};
      window.print = () => { throw Error('Unexpected print dialog'); };
    });
    assert.deepEqual(await page.evaluate(script), {ok:true,pages:2});
    assert.equal(await page.locator('#page-container').textContent(), '12');
    assert.equal(await page.locator('#studotools-document-container').getAttribute('data-done'), '2');
    await page.evaluate(() => {
      document.getElementById('studotools-document-container').remove();
      window.__NEXT_DATA__.props.pageProps.pageDataList[0].pageNumber = 3;
    });
    assert.ok((await page.evaluate(script)).error);
    assert.equal(await page.locator('#page-container').count(), 0);
  } finally { await browser.close(); }
})();
