// Five-field cron: minute hour day-of-month month day-of-week.
// Supports *, lists, ranges and steps. Day 7 is Sunday, like 0.

const BOUNDS: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]]

function field(src: string, [lo, hi]: [number, number], dow: boolean): Set<number> {
  const out = new Set<number>()
  for (const part of src.split(',')) {
    const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/)
    if (!m) throw new Error(`Bad cron field "${part}"`)
    const step = m[2] ? Number(m[2]) : 1
    let [a, b] = m[1] === '*' ? [lo, hi] : m[1]!.split('-').map(Number) as [number, number?]
    if (b === undefined) b = m[2] ? hi : a
    if (step < 1 || a < lo || b > (dow ? 7 : hi) || a > b) throw new Error(`Cron field "${part}" is out of range`)
    for (let v = a; v <= b; v += step) out.add(dow && v === 7 ? 0 : v)
  }
  return out
}

export interface Cron {
  sets: Set<number>[]
  domStar: boolean
  dowStar: boolean
}

export function parseCron(expr: string): Cron {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) throw new Error('A cron expression has 5 fields: minute hour day month weekday')
  return { sets: parts.map((p, i) => field(p, BOUNDS[i]!, i === 4)), domStar: parts[2] === '*', dowStar: parts[4] === '*' }
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** The wall-clock fields of `date` in time zone `tz`. */
function wall(date: Date, tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', minute: 'numeric', hour: 'numeric', day: 'numeric', month: 'numeric', weekday: 'short' })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  )
  return [Number(parts.minute), Number(parts.hour), Number(parts.day), Number(parts.month), WEEKDAY[parts.weekday!]!]
}

export function matches(cron: Cron, date: Date, tz = 'UTC'): boolean {
  const [min, hour, dom, mon, dow] = wall(date, tz) as [number, number, number, number, number]
  if (!cron.sets[0]!.has(min) || !cron.sets[1]!.has(hour) || !cron.sets[3]!.has(mon)) return false
  const domOk = cron.sets[2]!.has(dom)
  const dowOk = cron.sets[4]!.has(dow)
  // Classic cron: when both day fields are restricted, either one may match
  if (!cron.domStar && !cron.dowStar) return domOk || dowOk
  return domOk && dowOk
}
