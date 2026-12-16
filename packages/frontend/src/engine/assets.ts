export interface AssetLoadProgress {
  completed: number
  total: number
}

export type AssetLoadProgressCallback = (progress: AssetLoadProgress) => void

const ASSET_BASE_URL = (import.meta.env.VITE_ASSET_BASE_URL ?? '').replace(/\/+$/, '')

export function getAssetUrl(path: string): string {
  const normalizedPath = path.replace(/^\/+/, '')
  return ASSET_BASE_URL
    ? `${ASSET_BASE_URL}/${normalizedPath}`
    : `./${normalizedPath}`
}

export async function loadSquareSVGImage(url: string): Promise<HTMLImageElement> {
  const res = await fetch(url)
  if (! res.ok) throw Error(`Failed to fetch ${url}: ${res.status}`)

  const doc = new DOMParser().parseFromString(await res.text(), 'image/svg+xml')
  const svg = doc.querySelector('svg')
  if (! svg) throw Error('invalid SVG: missing <svg>')

  // Firefox can stretch viewBox-only SVGs when drawn onto a canvas.
  svg.setAttribute('width', '512')
  svg.setAttribute('height', '512')
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' })
  const objectUrl = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = objectUrl
    await image.decode()
    return image
  }
  finally {
    URL.revokeObjectURL(objectUrl)
  }
}
