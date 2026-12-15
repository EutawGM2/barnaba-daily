const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [style, z] of [['positron', 8], ['positron', 11], ['dark', 9], ['fiord', 9], ['liberty', 9], ['bright', 9]]) {
    const p = await b.newPage({ viewport: { width: 390, height: 420 }, deviceScaleFactor: 3 });
    p.on('pageerror', (e) => console.log('ERR', style, e.message));
    await p.goto(`http://localhost:8000/.github/probe/map.html?style=${style}&z=${z}`);
    try { await p.waitForFunction(() => window.done, null, { timeout: 45000 }); } catch { console.log('TIMEOUT', style); }
    console.log('STYLE', style, z, await p.evaluate(() => window.err || ''), (await p.evaluate(() => window.layerInfo || '')).slice(0, 3000));
    if (['positron', 'dark'].includes(style)) {
      const jpg = (await p.screenshot({ type: 'jpeg', quality: 60, clip: { x: 60, y: 80, width: 270, height: 260 } })).toString('base64');
      console.log(`IMG ${style}-${z} ${jpg.length}`);
      for (let i = 0; i < jpg.length; i += 8000) console.log(`B64 ${style}-${z} ${jpg.slice(i, i + 8000)}`);
    }
    await p.close();
  }
  await b.close();
})();
