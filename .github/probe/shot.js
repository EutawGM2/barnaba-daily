// run 2
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const theme of ['light', 'dark']) {
    const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: theme });
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text().slice(0, 200)); });
    await p.route('**/*', (r) => {
      const u = r.request().url();
      if (u.includes('/api/weather/place')) return r.fulfill({ json: { place: { name: 'Severna Park, MD', lat: 39.0704, lon: -76.5452 } } });
      if (u.startsWith('http://localhost:8000/api/')) return r.fulfill({ json: {} });
      return r.continue();
    });
    await p.goto('http://localhost:8000/#weather/radar');
    await p.waitForSelector('#wxm', { timeout: 30000 });
    await p.waitForTimeout(7000);
    await p.click('[data-wxm-label="temp"]');
    for (const preset of ['sp', 'mdde']) {
      if (preset !== 'sp') await p.click(`[data-wxm-go="${preset}"]`);
      await p.waitForTimeout(7000);
      const labs = (await p.locator('.wxm-lab').allInnerTexts()).map((t) => t.replace(/\n/g, ' '));
      console.log('INFO', theme, preset, JSON.stringify(labs), 'errors', JSON.stringify(errs));
      const box = await p.locator('#wxm').boundingBox();
      const jpg = (await p.screenshot({ type: 'jpeg', quality: 55, clip: box })).toString('base64');
      for (let i = 0; i < jpg.length; i += 8000) console.log(`B64 ${theme}-${preset} ${jpg.slice(i, i + 8000)}`);
    }
    await p.close();
  }
  await b.close();
})();
