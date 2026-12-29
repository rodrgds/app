// Replaces the slow parts of Blood's Canvas 2D painter. stage.py puts each of these functions in the
// place of the one with the same name in render.js. The upstream ones save, reset and clip for every
// single shape. Here the canvas keeps its plain state, and a clip stays on until another one is needed.

// Colours repeat all over a frame. A slot holds the last one that landed there.
const colorLow = new Uint32Array(256), colorHigh = new Uint32Array(256), colorText = new Array(256).fill('transparent')

function decodePremulColor(data, off) {
  const low = data.getUint32(off, true), high = data.getUint32(off + 4, true)
  const i = (Math.imul(low ^ Math.imul(high, 31), 0x9e3779b1) >>> 24)
  if (colorLow[i] === low && colorHigh[i] === high) return colorText[i]
  const rawA = decodeHalf(high >>> 16)
  let text = 'transparent'
  if (rawA > 0 && Number.isFinite(rawA)) {
    const part = word => linToSrgbByte(decodeHalf(word) / rawA)
    text = `rgba(${part(low & 0xffff)},${part(low >>> 16)},${part(high & 0xffff)},${Math.min(1, rawA)})`
  }
  colorLow[i] = low; colorHigh[i] = high
  return colorText[i] = text
}

// The clip that is on, and the paint set since it went on. Restoring the canvas forgets both.
let clipped = false, clipX = 0, clipY = 0, clipW = 0, clipH = 0, clipR = null
let fillNow = '', strokeNow = '', fontNow = '', alignNow = ''

function unclip(ctx) {
  if (!clipped) return
  ctx.restore()
  clipped = false
  fillNow = strokeNow = fontNow = alignNow = ''
}

function fillWith(ctx, color) { if (fillNow !== color) ctx.fillStyle = fillNow = color }
function strokeWith(ctx, color) { if (strokeNow !== color) ctx.strokeStyle = strokeNow = color }

const sameRadii = (a, b) => a === b || !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]

// Whether a box lies in a clip with a point to spare, so its soft edges can't touch the clip's.
function fits(left, top, right, bottom, x, y, w, h, radii) {
  const m = radii ? 1 + Math.max(radii[0], radii[1], radii[2], radii[3]) : 1
  return left >= x + m && top >= y + m && right <= x + w - m && bottom <= y + h - m
}

// Get ready to draw something in the box left, top, right, bottom under a clip. False when nothing
// of it can show.
function within(ctx, left, top, right, bottom, x, y, w, h, radii) {
  if (x === 0 && y === 0 && w === 0 && h === 0) { unclip(ctx); return true }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(w > 0) || !(h > 0) || w === Infinity || h === Infinity) return false
  if (clipped && x === clipX && y === clipY && w === clipW && h === clipH && sameRadii(radii, clipR)) return true
  if (right <= x - 1 || bottom <= y - 1 || left >= x + w + 1 || top >= y + h + 1) return false
  if (fits(left, top, right, bottom, x, y, w, h, radii)) {
    if (clipped && !fits(left, top, right, bottom, clipX, clipY, clipW, clipH, clipR)) unclip(ctx)
    return true
  }
  unclip(ctx)
  ctx.save()
  clipped = true
  clipX = x; clipY = y; clipW = w; clipH = h; clipR = radii
  ctx.beginPath()
  if (radii) ctx.roundRect(x, y, w, h, radii)
  else ctx.rect(x, y, w, h)
  ctx.clip()
  return true
}

const corners = [0, 0, 0, 0]
const clear = ink => ink === 'transparent' ? ink : ink.replace(/[^,]*$/, '0)')

function createQuadPainter(ctx, frame, data, fbClipCount, field, pointerFocus, scale) {
  const half = p => decodeHalf(data.getUint16(p, true))
  const float = p => data.getFloat32(p, true)
  // Canvas expects straight sRGB; the GPU records contain premultiplied linear color.
  const color = p => decodePremulColor(data, p)
  return function drawOne(p, flags) {
    if ((field || pointerFocus) && isSuppressedQuad(data, p, field, pointerFocus)) return
    const x = float(p + QUAD.rect), y = float(p + QUAD.rect + 4)
    const w = float(p + QUAD.rect + 8), h = float(p + QUAD.rect + 12)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || !(w > 0 && h > 0)) return
    const kind = data.getUint32(p + QUAD.kind, true)
    const border = finiteNonNeg(half(p + QUAD.border))
    const fill = kind === QUAD_KIND.gradient ? '' : color(p + QUAD.fill)
    let blur = 0, dy = 0, sa = 0, stroke = 'transparent'
    if (kind === QUAD_KIND.gradient) {
      const rimAlpha = Math.min(1, finiteNonNeg(half(p + QUAD.shadow + 2)))
      if (border > 0 && rimAlpha > 0.001) stroke = `rgba(255,255,255,${rimAlpha})`
    } else {
      if (kind === QUAD_KIND.rect) {
        blur = finiteNonNeg(half(p + QUAD.shadow))
        const rawDy = half(p + QUAD.shadow + 2)
        dy = Number.isFinite(rawDy) ? rawDy : 0
        sa = Math.min(1, finiteNonNeg(half(p + QUAD.shadow + 6)))
      }
      if (border > 0 && kind !== QUAD_KIND.glow && kind !== QUAD_KIND.vibrancy) stroke = color(p + QUAD.secondInk)
    }
    const hasShadow = blur > 0.01 && sa > 0.001
    if (fill === 'transparent' && stroke === 'transparent' && !hasShadow) return
    const spread = hasShadow ? blur * 2 + Math.abs(dy) : 0
    if (flags & QUAD_CLIP_INDEX) {
      const c = readClipSlot(frame.clips, fbClipCount, flags >>> 16)
      if (!within(ctx, x - spread, y - spread, x + w + spread, y + h + spread, c.rect[0], c.rect[1], c.rect[2], c.rect[3], c.radii)) return
    } else if (!within(ctx, x - spread, y - spread, x + w + spread, y + h + spread,
      float(p + QUAD.clip), float(p + QUAD.clip + 4), float(p + QUAD.clip + 8), float(p + QUAD.clip + 12), null)) return
    if (kind === QUAD_KIND.gradient) {
      const vertical = half(p + QUAD.shadow) > 0.5
      const g = vertical ? ctx.createLinearGradient(x, y, x, y + h) : ctx.createLinearGradient(x, y, x + w, y)
      const from = color(p + QUAD.fill), to = color(p + QUAD.secondInk)
      // Clear ink has no color, and Canvas would fade through black to it.
      g.addColorStop(0, from === 'transparent' ? clear(to) : from)
      g.addColorStop(1, to === 'transparent' ? clear(from) : to)
      ctx.fillStyle = g
      fillNow = ''
    } else fillWith(ctx, fill)
    for (let i = 0; i < 4; i++) corners[i] = finiteNonNeg(half(p + QUAD.radii + i * 2))
    if (!hasShadow && stroke === 'transparent' && !corners[0] && !corners[1] && !corners[2] && !corners[3]) {
      ctx.fillRect(x, y, w, h)
      return
    }
    // Canvas multiplies shadow alpha by fill alpha, so cast clear-fill shadows from an offscreen opaque path.
    const clearShadow = hasShadow && finiteNonNeg(half(p + QUAD.fill + 6)) === 0
    const shadowShift = clearShadow ? Math.ceil(Math.max(0, x) + w + blur * 4 + 64) + 4096 : 0
    const skipShadowFill = clearShadow && (x - shadowShift + w >= 0 || !Number.isFinite(shadowShift * scale))
    ctx.beginPath()
    ctx.roundRect(skipShadowFill ? x : x - shadowShift, y, w, h, corners)
    if (hasShadow && !skipShadowFill) {
      ctx.save()
      if (clearShadow) ctx.fillStyle = '#000'
      ctx.shadowColor = `rgba(0,0,0,${sa})`
      ctx.shadowBlur = blur * scale
      ctx.shadowOffsetX = shadowShift * scale
      ctx.shadowOffsetY = dy * scale
      ctx.fill()
      ctx.restore()
      if (clearShadow && stroke !== 'transparent') {
        ctx.beginPath()
        ctx.roundRect(x, y, w, h, corners)
      }
    } else if (!hasShadow) ctx.fill()
    if (stroke !== 'transparent') {
      ctx.save()
      ctx.clip()
      ctx.lineWidth = 2 * border
      ctx.strokeStyle = stroke
      ctx.stroke()
      ctx.restore()
    }
  }
}

// Where the ink of a text falls around its anchor. Most text needs no clip at all, and this says so.
const styles = new Map()
document.fonts.addEventListener('loadingdone', () => styles.clear())

function styleOf(face, size, align) {
  const key = (size * 64) * 256 + face * 4 + align
  let style = styles.get(key)
  if (!style) {
    if (styles.size > 200) styles.clear()
    style = { font: (FACES[face] ?? FACES[0]).replace('{s}', String(size)), align: ['left', 'center', 'right'][align] ?? 'left', ink: new Map(), cut: new Map() }
    styles.set(key, style)
  }
  return style
}

function inkOf(ctx, style, text) {
  let ink = style.ink.get(text)
  if (!ink) {
    if (style.ink.size > 2000) style.ink.clear()
    const m = ctx.measureText(text)
    ink = [m.actualBoundingBoxLeft, m.actualBoundingBoxAscent, m.actualBoundingBoxRight, m.actualBoundingBoxDescent, m.width]
    style.ink.set(text, ink)
  }
  return ink
}

// Text wider than its box ends in an ellipsis, by the same rule as on the Mac. A field scrolls its
// text inside a clip of its own instead.
function shortened(ctx, style, r) {
  const { text, w, bounds } = r
  if (!(w > 20) || text.length < 2 || inkOf(ctx, style, text)[4] <= w + 1) return text
  const from = r.x - r.shift
  if (r.shift < 0 && bounds[2] > 0 && bounds[3] > 0 && bounds[0] >= from - 0.5 && bounds[0] + bounds[2] <= from + w + 0.5) return text
  const key = w + ' ' + text
  let cut = style.cut.get(key)
  if (cut === undefined) {
    if (style.cut.size > 500) style.cut.clear()
    let lo = 0, hi = text.length
    while (lo < hi) {
      const mid = lo + hi + 1 >> 1
      if (ctx.measureText(text.slice(0, mid) + '\u2026').width <= w) lo = mid
      else hi = mid - 1
    }
    // Never half of a character pair.
    if (lo > 0 && (text.charCodeAt(lo - 1) & 0xfc00) === 0xd800) lo--
    cut = text.slice(0, lo).trimEnd() + '\u2026'
    style.cut.set(key, cut)
  }
  return cut
}

function paintRun(ctx, r, scale) {
  if (!hasRunBox(r)) return
  const { face, size, scaleY = 1, align, ink: fill, x, y, w, h, bounds, radii } = r
  const style = styleOf(face, size, align & 3)
  if (fontNow !== style.font) ctx.font = fontNow = style.font
  if (alignNow !== style.align) ctx.textAlign = alignNow = style.align
  const text = scaleY === 1 ? shortened(ctx, style, r) : r.text
  const tx = x + (align & 3) * w / 2
  const cy = Math.round((y + h / 2) * scale) / scale
  // The box of a run clips it, on top of its own clip. Overflowing text must not be squeezed instead.
  let bx = bounds[0], by = bounds[1], bw = bounds[2], bh = bounds[3], round = radii
  const free = bx === 0 && by === 0 && bw === 0 && bh === 0
  if (!free && !(bw > 0 && bh > 0 && Number.isFinite(bx) && Number.isFinite(by))) return
  const ink = scaleY === 1 ? inkOf(ctx, style, text) : null
  const left = ink ? tx - ink[0] : -Infinity, top = ink ? cy - ink[1] : -Infinity
  const right = ink ? tx + ink[2] : Infinity, bottom = ink ? cy + ink[3] : Infinity
  const boxed = free || bx < x || by < y || endExceeds(bx, bw, x, w) || endExceeds(by, bh, y, h)
  let extra = false
  if (boxed && !fits(left, top, right, bottom, x, y, w, h, null)) {
    if (free || !round) {
      const x1 = free ? x + w : Math.min(bx + bw, x + w), y1 = free ? y + h : Math.min(by + bh, y + h)
      bx = free ? x : Math.max(bx, x); by = free ? y : Math.max(by, y)
      bw = x1 - bx; bh = y1 - by
      if (!(bw > 0 && bh > 0)) return
    } else extra = true
  }
  if (!within(ctx, left, top, right, bottom, bx, by, bw, bh, round)) return
  // Turning a clip off or on takes the font with it.
  if (extra || scaleY !== 1) {
    ctx.save()
    if (extra) { ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip() }
  }
  if (fontNow !== style.font) ctx.font = fontNow = style.font
  if (alignNow !== style.align) ctx.textAlign = alignNow = style.align
  fillWith(ctx, fill)
  if (scaleY !== 1) {
    ctx.translate(0, cy)
    ctx.scale(1, scaleY)
    ctx.fillText(text, tx, 0)
  } else ctx.fillText(text, tx, cy)
  if (extra || scaleY !== 1) { ctx.restore(); fillNow = fontNow = alignNow = '' }
}

// Text hardly changes between frames. A slot keeps the last string that landed there, so it is
// neither decoded nor hashed again.
const words = new Array(1024).fill('')

function word(bytes, start, length) {
  if (length > 48) return decoder.decode(bytes.subarray(start, start + length))
  let hash = length
  for (let i = start; i < start + length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193)
  hash = (hash ^ hash >>> 15) & 1023
  const old = words[hash]
  if (old.length === length) {
    let i = 0
    while (i < length && old.charCodeAt(i) === bytes[start + i]) i++
    if (i === length) return old
  }
  return words[hash] = decoder.decode(bytes.subarray(start, start + length))
}

const inks = new Map()

function inkText(rgba) {
  let text = inks.get(rgba)
  if (!text) {
    if (inks.size > 500) inks.clear()
    text = `rgba(${rgba & 255},${rgba >>> 8 & 255},${rgba >>> 16 & 255},${(rgba >>> 24) / 255})`
    inks.set(rgba, text)
  }
  return text
}

export function readRuns(buffer, r, nr, text, nt, clips = null, clipCount = 0) {
  if (!nr || !r) return []
  const validClips = validCount(clips, clipCount, STRIDE.clip)
  const data = new DataView(buffer), bytes = new Uint8Array(buffer), slots = []
  const float = p => data.getFloat32(p, true)
  const runs = []
  for (let i = 0; i < nr; i++) {
    const p = r + i * STRIDE.run
    const start = data.getUint32(p + RUN.byteOff, true), length = data.getUint32(p + RUN.byteLen, true)
    if (start + length > nt) throw Error('Invalid text range')
    const sizeMilli = data.getUint16(p + RUN.sizeMilli, true)
    if (sizeMilli === 0) continue
    const rawAlign = data.getUint8(p + RUN.align)
    const banded = (rawAlign & (RUN_BANDED | RUN_CLIP_INDEX)) === (RUN_BANDED | RUN_CLIP_INDEX)
    let bounds, radii = null
    if (rawAlign & RUN_CLIP_INDEX) {
      const slot = data.getUint32(p + RUN.clip, true)
      if (banded && slot === NO_CLIP) bounds = [0, 0, 0, 0]
      else {
        const c = slots[slot] ??= readClipSlot(clips, validClips, slot)
        bounds = c.rect
        radii = c.radii
      }
    } else bounds = [float(p + RUN.clip), float(p + RUN.clip + 4), float(p + RUN.clip + 8), float(p + RUN.clip + 12)]
    const band = banded ? (data.getUint32(p + RUN.clip + 4, true) & 0xff) : 0
    // Matches `ui_run_scale` / `ui_run_scale_y` in pkg/ui/ui_clips.h: lane 2 is X/uniform scale
    // (0 is 1:1), lane 3 is total Y scale (0 inherits lane 2).
    const rawScale = banded ? float(p + RUN.clip + 8) : 1
    const runScale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 1
    const rawScaleY = banded ? float(p + RUN.clip + 12) : 0
    const runScaleY = Number.isFinite(rawScaleY) && rawScaleY > 0 ? rawScaleY : runScale
    runs.push({
      x: float(p + RUN.rect) + float(p + RUN.shift), y: float(p + RUN.rect + 4) + float(p + RUN.shift + 4),
      w: float(p + RUN.rect + 8), h: float(p + RUN.rect + 12),
      shift: float(p + RUN.shift), bounds, radii, band,
      size: (sizeMilli / 64) * runScale,
      scaleY: runScaleY / runScale,
      face: data.getUint8(p + RUN.face),
      align: rawAlign & 3,
      overlay: (rawAlign & RUN_OVERLAY) !== 0,
      ink: inkText(data.getUint32(p + RUN.rgba, true)),
      text: word(bytes, text + start, length),
    })
  }
  return runs
}
