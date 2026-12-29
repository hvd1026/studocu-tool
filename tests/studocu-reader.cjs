// Regression for the Studocu VN four-page reader when the page 2 asset fails.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const script = fs.readFileSync('download.js','utf8') + '\nstudocuDownload(0)';
    await page.route('https://www.studocu.vn/**', r => r.fulfill({contentType:'text/html',body:'<body></body>'}));
    await page.route('https://doc-assets.studocu.com/**', r => r.fulfill({
      status:403, headers:{'Access-Control-Allow-Origin':'*'}, body:'Unavailable'
    }));
    await page.goto('https://www.studocu.vn/vn/document/course/test/152117826?sid=example');
    await page.evaluate(() => {
      document.body.innerHTML = [1,2,3,4].map(n =>
        '<div data-page-index="'+(n-1)+'" style="height:1000px"><div class="page-content"></div></div>').join('');
      const style = document.createElement('style');
      style.textContent = '.pc {display:none} .pf {position:relative;width:300px;height:400px} .bi {width:300px;height:400px}';
      document.head.append(style);
      document.querySelector('[data-page-index="3"] .page-content').innerHTML = '<div class="pf">Page 4</div>';
      const image = '<img class="bi" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'600\' height=\'800\'/%3E">';
      document.querySelector('.page-content').innerHTML = image;
      new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          setTimeout(() => {
            entry.target.firstChild.innerHTML = '<div class="pf">Page 2<span class="watermark">mark</span></div>';
          }, 450);
        }
      }).observe(document.querySelector('[data-page-index="1"]'));
      window.__NEXT_DATA__={props:{pageProps:{
        documentAccess:{url:'https://doc-assets.studocu.com/',objectKey:'doc/',signedQueryParams:{global:'?v=1'}},
        pageDataList:[1,2,3,4].map(n => ({pageNumber:n,pageHtmlWrapper:'<div class="pf">',pageHtml:n===2 ? null :
          n===4 ? '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">' :
          n===3 ? '<div class="pc">Page 3</div>' : 'Page 1'}))
      }}};
    });
    const job = page.evaluate(script);
    await page.waitForFunction(()=>Number(document.getElementById('studotools-document-container')?.dataset.done)>0,null,{timeout:2000});
    assert.deepEqual(await job,{ok:true,pages:4});
    assert.equal(await page.locator('#page-container').textContent(),'Page 1Page 2Page 3Page 4');
    assert.equal(await page.evaluate(()=>scrollY),0);
    const pdf = await page.pdf({preferCSSPageSize:true});
    const text = execFileSync('pdftotext',['-','-'],{input:pdf,encoding:'utf8'});
    assert.deepEqual(text.trimEnd().split('\f').map(s=>s.trim()), ['Page 1','Page 2','Page 3','Page 4']);
  } finally { await browser.close(); }
})();
