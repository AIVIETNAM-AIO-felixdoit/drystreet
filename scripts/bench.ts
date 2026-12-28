// npm run bench            compare placement strategies in the four preset cities
// npm run bench -- compare 0   only the first city
// npm run bench -- agree   check the GPU solver against the CPU reference
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
const mode = process.argv[2] === 'agree' ? 'agree' : 'compare'
const server = await createServer({ server: { port: 5199, hmr: false, watch: null }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--use-angle=default', '--ignore-gpu-blocklist'] })
// One city at a time: they share a graphics card, so running them together would spoil the timings.
const only = process.argv[3]
for (const i of only ? [+only] : [0, 1, 2, 3]) {
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto('http://localhost:5199/bench.html')
  await page.waitForFunction(() => 'bench' in window)
  console.log(JSON.stringify(await page.evaluate(([m, k]) => (window as any).bench[m](k), [mode, i] as const)))
  await page.close()
}
await browser.close()
await server.close()
