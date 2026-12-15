// probe run 2
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const theme of ['light', 'dark']) {
    const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: theme });
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() !== 'log') errs.push(m.type() + ': ' + m.text().slice(0, 200)); });
    await p.route('**/*', (r) => {
      const u = r.request().url();
      if (u.includes('/api/weather/place')) return r.fulfill({ json: { place: { name: 'Severna Park, MD', lat: 39.0704, lon: -76.5452 } } });
      if (u.startsWith('http://localhost:8000/api/')) return r.fulfill({ json: {} });
      return r.continue();
    });
    await p.goto('http://localhost:8000/#weather/radar');
    await p.waitForSelector('#wxm', { timeout: 30000 });
    await p.waitForTimeout(9000);
    const info = await p.evaluate(() => ({ gl: document.querySelectorAll('#wxm canvas').length, raster: document.querySelectorAll('#wxm .wxm-base').length,
      attr: (document.querySelector('#wxm .leaflet-control-attribution') || {}).innerText }));
    console.log('INFO', theme, JSON.stringify(info), 'errors', JSON.stringify(errs));
    const box = await p.locator('#wxm').boundingBox();
    const jpg = (await p.screenshot({ type: 'jpeg', quality: 60, clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 420) } })).toString('base64');
    for (let i = 0; i < jpg.length; i += 8000) console.log(`B64 ${theme} ${jpg.slice(i, i + 8000)}`);
    await p.close();
  }
  await b.close();
})();
