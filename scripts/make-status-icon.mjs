// Zero-dependency macOS menu-bar template icons on transparency. macOS treats alpha as a template
// mask, so Loading, Success, and Alert adapt to light/dark menu bars and the system highlight colour.
// Loading is a rotation frame sequence because mirrored menu bars redraw from status-item image
// updates rather than a CA layer animation attached to the primary button.
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../assets/status-bar')
const SS = 4
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()
function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}
function png(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const X_START = 0.18
const X_END = 0.82
const SEGMENTS = 112
const waves = [
  { base: 0.395, amplitude: 0.070, radius: 0.042, alpha: 0.62, phase: 0 },
  { base: 0.575, amplitude: 0.079, radius: 0.067, alpha: 1, phase: 0 },
].map((wave) => ({
  ...wave,
  points: Array.from({ length: SEGMENTS + 1 }, (_, index) => {
    const x = X_START + (X_END - X_START) * (index / SEGMENTS)
    return [x, wave.base + wave.amplitude * Math.sin(2 * Math.PI * (x + wave.phase))]
  }),
}))

function distanceToSegmentSquared(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length))
  const cx = ax + t * dx
  const cy = ay + t * dy
  return (px - cx) ** 2 + (py - cy) ** 2
}

function waveAlpha(px, py) {
  let alpha = 0
  for (const wave of waves) {
    const radiusSquared = wave.radius * wave.radius
    for (let index = 0; index < wave.points.length - 1; index++) {
      const [ax, ay] = wave.points[index]
      const [bx, by] = wave.points[index + 1]
      if (distanceToSegmentSquared(px, py, ax, ay, bx, by) <= radiusSquared) {
        alpha = Math.max(alpha, wave.alpha)
        break
      }
    }
  }
  return alpha
}

function renderTemplate(
  alphaAt,
  {
    maxWidth = 0.82,
    maxHeight = 0.82,
    maxCenterOffsetX = 0.015,
    maxCenterOffsetY = 0.02,
  } = {},
) {
  const size = 144
  const pixels = Buffer.alloc(size * size * 4)
  let minX = size
  let maxX = -1
  let minY = size
  let maxY = -1
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let alpha = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          alpha = Math.max(alpha, alphaAt((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size))
        }
      }
      const byte = Math.round(alpha * 255)
      if (byte > 0) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
      pixels[(y * size + x) * 4 + 3] = byte
    }
  }
  const bounds = {
    width: (maxX - minX + 1) / size,
    height: (maxY - minY + 1) / size,
    centerX: (minX + maxX + 1) / size / 2,
    centerY: (minY + maxY + 1) / size / 2,
  }
  if (
    bounds.width > maxWidth ||
    bounds.height > maxHeight ||
    Math.abs(bounds.centerX - 0.5) > maxCenterOffsetX ||
    Math.abs(bounds.centerY - 0.5) > maxCenterOffsetY
  ) {
    throw new Error(`status icon bounds drifted: ${JSON.stringify(bounds)}`)
  }
  return { pixels, size, bounds }
}

function strokeAlpha(px, py, segments, radius) {
  const radiusSquared = radius * radius
  for (const [ax, ay, bx, by] of segments) {
    if (distanceToSegmentSquared(px, py, ax, ay, bx, by) <= radiusSquared) return 1
  }
  return 0
}


function loadingAlpha(px, py, rotation = 0) {
  const radius = 0.32
  const stroke = 0.062
  const gapHalfAngle = 0.38
  const dx = px - 0.5
  const dy = py - 0.5
  const distance = Math.hypot(dx, dy)
  const rawAngle = Math.atan2(dy, dx) - rotation
  const angle = Math.atan2(Math.sin(rawAngle), Math.cos(rawAngle))
  if (Math.abs(distance - radius) <= stroke && Math.abs(angle) >= gapHalfAngle) return 1
  const upperAngle = rotation + gapHalfAngle
  const lowerAngle = rotation - gapHalfAngle
  return Math.hypot(px - (0.5 + radius * Math.cos(upperAngle)), py - (0.5 + radius * Math.sin(upperAngle))) <= stroke ||
    Math.hypot(px - (0.5 + radius * Math.cos(lowerAngle)), py - (0.5 + radius * Math.sin(lowerAngle))) <= stroke
    ? 1
    : 0
}

function successAlpha(px, py) {
  return strokeAlpha(
    px,
    py,
    [
      [0.22, 0.52, 0.42, 0.70],
      [0.42, 0.70, 0.79, 0.30],
    ],
    0.07,
  )
}

function alertAlpha(px, py) {
  const stem = strokeAlpha(px, py, [[0.5, 0.23, 0.5, 0.56]], 0.065)
  const dot = Math.hypot(px - 0.5, py - 0.76) <= 0.075 ? 1 : 0
  return Math.max(stem, dot)
}

mkdirSync(DIR, { recursive: true })
const LOADING_FRAME_COUNT = 16
const loadingFrames = Array.from({ length: LOADING_FRAME_COUNT }, (_, index) => {
  const rotation = (2 * Math.PI * index) / LOADING_FRAME_COUNT
  const name = index === 0
    ? 'tide-loading-template.png'
    : `tide-loading-${String(index).padStart(2, '0')}-template.png`
  const template = renderTemplate(
    (px, py) => loadingAlpha(px, py, rotation),
    {
      maxWidth: 0.8,
      maxHeight: 0.8,
      maxCenterOffsetX: 0.06,
      maxCenterOffsetY: 0.06,
    },
  )
  return [name, template]
})
const templates = [
  ['tide-template.png', renderTemplate(waveAlpha)],
  ...loadingFrames,
  ['tide-success-template.png', renderTemplate(successAlpha, { maxWidth: 0.78 })],
  ['tide-alert-template.png', renderTemplate(alertAlpha, { maxWidth: 0.4, maxCenterOffsetY: 0.03 })],
]
for (const [name, template] of templates) {
  writeFileSync(resolve(DIR, name), png(template.size, template.size, template.pixels))
  const { width, height, centerX, centerY } = template.bounds
  console.log(`wrote ${name} (${width.toFixed(3)} × ${height.toFixed(3)}, center ${centerX.toFixed(3)}, ${centerY.toFixed(3)})`)
}
