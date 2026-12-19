export type Point = { x: number; y: number }
export type Bounds = { left: number; top: number; right: number; bottom: number }
export type Playground = { limits: Bounds; obstacles: Bounds[] }

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export function inside(p: Point, bounds: Bounds): Point {
  return {
    x: Math.max(bounds.left, Math.min(bounds.right, p.x)),
    y: Math.max(bounds.top, Math.min(bounds.bottom, p.y)),
  }
}

// Work in centre coordinates. Inflate the controls by the silhouette, not by
// the full transparent atlas cell. A route must clear them along its entire length.
export function playground(w: number, h: number, width: number, height: number, boxes: Bounds[], padding = width / 2): Playground {
  const limits = { left: width / 2, top: height / 2, right: w - width / 2, bottom: h - height / 2 }
  const obstacles = boxes.map(r => ({ left: r.left - padding - 4, right: r.right + padding + 4,
    top: r.top - height / 2 - 4, bottom: r.bottom + height / 2 + 4 }))
  return { limits, obstacles }
}

export function clearPath(from: Point, to: Point, obstacles: Bounds[]) {
  return !obstacles.some(rect => {
    let enter = 0, exit = 1
    for (const axis of ['x', 'y'] as const) {
      const start = from[axis], delta = to[axis] - start
      const min = axis === 'x' ? rect.left : rect.top, max = axis === 'x' ? rect.right : rect.bottom
      if (!delta) {
        if (start < min || start > max) return false
        continue
      }
      const a = (min - start) / delta, b = (max - start) / delta
      enter = Math.max(enter, Math.min(a, b))
      exit = Math.min(exit, Math.max(a, b))
      if (enter > exit) return false
    }
    return true
  })
}

export function restingPlace(preferred: Point, { limits, obstacles }: Playground): Point | undefined {
  const origin = inside(preferred, limits)
  if (clearPath(origin, origin, obstacles)) return origin
  let best: Point | undefined
  let nearest = Infinity
  for (let i = 0; i <= 24; i++) {
    for (let j = 0; j <= 18; j++) {
      const p = { x: limits.left + (limits.right - limits.left) * i / 24, y: limits.top + (limits.bottom - limits.top) * j / 18 }
      const d = distance(p, origin)
      if (d < nearest && clearPath(p, p, obstacles)) { best = p; nearest = d }
    }
  }
  return best
}

// Try a direct stroll, then a single turn around a row of controls. A nearby
// walk stays in a circle around the last drop, so repeated walks cannot drift.
export function stroll(from: Point, home: Point, area: Playground, nearby: boolean): Point[] {
  const { limits, obstacles } = area
  const radius = nearby ? 175 : Infinity
  const spread = Math.min(radius, Math.max(limits.right - limits.left, limits.bottom - limits.top))
  let best: Point[] = [], score = 0
  for (let i = 0; i < 48; i++) {
    const angle = Math.PI * 2 * (i + Math.random()) / 48
    const length = spread * (.15 + Math.random() * .85)
    const p = inside({ x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length }, limits)
    const d = distance(from, p)
    if (d < 60 || distance(p, home) > radius || !clearPath(p, p, obstacles)) continue
    const rank = Math.min(d, 460) * (.45 + Math.random())
    if (rank <= score) continue
    if (clearPath(from, p, obstacles)) best = [p]
    else {
      const turn = [{ x: from.x, y: p.y }, { x: p.x, y: from.y }].find(v =>
        distance(v, home) <= radius && clearPath(from, v, obstacles) && clearPath(v, p, obstacles))
      if (!turn) continue
      best = [turn, p]
    }
    score = rank
  }
  return best
}

export function glide(p: Point, velocity: Point, ms: number, area: Playground) {
  const raw = { x: p.x + velocity.x * ms, y: p.y + velocity.y * ms }
  const next = inside(raw, area.limits)
  if (!clearPath(p, next, area.obstacles)) return { point: p, velocity: { x: 0, y: 0 } }
  const decay = Math.exp(-ms / 105)
  return { point: next, velocity: {
    x: velocity.x * decay * (raw.x === next.x ? 1 : -.48),
    y: velocity.y * decay * (raw.y === next.y ? 1 : -.48),
  } }
}
