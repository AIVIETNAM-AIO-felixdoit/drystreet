import type { Io } from './city'

export const browserIo: Io = {
  json: async (u) => { const r = await fetch(u); if (!r.ok) throw new Error('Map data did not load. Try again.'); return r.json() },
  bytes: async (u) => { const r = await fetch(u); return r.ok ? { data: await r.arrayBuffer(), headers: r.headers } : null },
  png: async (d) => {
    // Colour management would corrupt the elevation packed into the RGB channels.
    const b = await createImageBitmap(new Blob([d], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
    const c = new OffscreenCanvas(b.width, b.height).getContext('2d', { willReadFrequently: true })!
    c.drawImage(b, 0, 0)
    return { width: b.width, data: c.getImageData(0, 0, b.width, b.height).data }
  },
}
