// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  ALLOWED,
  advisoriesOf,
  evaluateAudit,
  formatAudit,
  run,
} from '../../scripts/audit-prod.mjs'

// `npm audit --omit=dev --json` of 2026-11-01, trimmed to the fields the script reads. The tests
// judge it with that day's allow-list (KNOWN); the script's own list is empty since v0.7.0.
function advisory(source: number, name: string, ghsa: string, severity: string, title: string) {
  return {
    source,
    name,
    dependency: name,
    title,
    url: `https://github.com/advisories/${ghsa}`,
    severity,
  }
}
const GLOB = advisory(
  1243901,
  'glob',
  'GHSA-3g3m-2fjr-6pw4',
  'moderate',
  'Glob: AbortSignal cancellation bypass allows post-timeout filesystem traversal',
)
const DEEPMERGE = advisory(
  1243505,
  'deepmerge',
  'GHSA-gcqx-w48m-w2h4',
  'low',
  'deepmerge mergeObject() allows prototype poisoning of returned objects',
)
const MINIMATCH = advisory(
  1243902,
  'minimatch',
  'GHSA-g3hv-75wg-m249',
  'moderate',
  'minimatch has potential denial of service via globparts amplification',
)

function report(...advisories: ReturnType<typeof advisory>[]) {
  const vulnerabilities: Record<string, unknown> = {
    // Packages that only point at the advisory of another one.
    nuxt: { name: 'nuxt', severity: 'low', via: ['@nuxt/nitro-server', 'nitropack'] },
    nitropack: { name: 'nitropack', severity: 'low', via: ['@rollup/plugin-node-resolve'] },
  }
  for (const found of advisories) {
    const known = vulnerabilities[found.name] as { via: unknown[] } | undefined
    if (known) known.via.push(found)
    else vulnerabilities[found.name] = { name: found.name, severity: found.severity, via: [found] }
  }
  return { auditReportVersion: 2, vulnerabilities, metadata: {} }
}

const TODAY = report(GLOB, DEEPMERGE, MINIMATCH)

// The allow-list of 2026-11-01, which matched that report. ALLOWED itself is empty since v0.7.0.
const KNOWN = [
  { id: 'GHSA-3g3m-2fjr-6pw4', name: 'glob', reason: 'build time only' },
  { id: 'GHSA-gcqx-w48m-w2h4', name: 'deepmerge', reason: 'build time only' },
  { id: 'GHSA-g3hv-75wg-m249', name: 'minimatch', reason: 'build time only' },
]

/** evaluateAudit with the allow-list of 2026-11-01, unless the options give another. */
const judge = (value: unknown, options: Parameters<typeof evaluateAudit>[1] = {}) =>
  evaluateAudit(value, { allowed: KNOWN, ...options })

function call(audit: () => string, argv: string[] = []) {
  const out: string[] = []
  const err: string[] = []
  const code = run(argv, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    audit,
    allowed: KNOWN,
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

const json = (value: unknown) => () => JSON.stringify(value)

describe('the allow-list', () => {
  it('is empty: npm reports no advisory for the production dependencies', () => {
    expect(ALLOWED).toEqual([])
  })

  it('is what the script uses when none is given', () => {
    expect(evaluateAudit(TODAY).judged.map((a) => a.status)).toEqual([
      'blocking',
      'blocking',
      'blocking',
    ])
    const out: string[] = []
    const code = run([], { out: (t) => out.push(t), err: () => {}, audit: json(TODAY) })
    expect(code).toBe(1)
  })
})

describe('advisoriesOf', () => {
  it('lists each advisory once, from the entries that have one', () => {
    expect(advisoriesOf(TODAY).map((a) => a.id)).toEqual([
      'GHSA-3g3m-2fjr-6pw4',
      'GHSA-gcqx-w48m-w2h4',
      'GHSA-g3hv-75wg-m249',
    ])
    const twice = report(GLOB)
    twice.vulnerabilities.archiver = { name: 'archiver', severity: 'moderate', via: [GLOB] }
    expect(advisoriesOf(twice)).toHaveLength(1)
  })

  it('keeps one entry per package when one advisory id is reported against several', () => {
    const fork = { ...GLOB, name: 'glob-fork', dependency: 'glob-fork' }
    const both = report(GLOB)
    both.vulnerabilities.fork = { name: 'glob-fork', severity: 'high', via: [fork] }
    expect(advisoriesOf(both).map((a) => a.name)).toEqual(['glob', 'glob-fork'])
    // The allow-list names the package, so only the allowed one is let through.
    const status = Object.fromEntries(judge(both).judged.map((a) => [a.name, a.status]))
    expect(status).toEqual({ glob: 'allowed', 'glob-fork': 'blocking' })
  })

  it('falls back to the npm id for an advisory without a GHSA url', () => {
    const odd = report({ ...GLOB, url: 'https://example.org/other' })
    expect(advisoriesOf(odd)[0]!.id).toBe('npm:1243901')
  })

  it('is empty for a clean report and throws for one without the vulnerabilities', () => {
    expect(advisoriesOf({ vulnerabilities: {} })).toEqual([])
    expect(() => advisoriesOf({})).toThrow('no "vulnerabilities"')
    expect(() => advisoriesOf(null)).toThrow('no "vulnerabilities"')
  })
})

describe('evaluateAudit', () => {
  const statuses = (value: unknown, minSeverity?: string) =>
    Object.fromEntries(judge(value, { minSeverity }).judged.map((a) => [a.name, a.status]))

  it('allows all three advisories of the report of 2026-11-01', () => {
    expect(statuses(TODAY)).toEqual({
      glob: 'allowed',
      deepmerge: 'allowed',
      minimatch: 'allowed',
    })
  })

  it('lists what is below a threshold that was set on purpose, and still fails the rest', () => {
    const fresh = advisory(5, 'jose', 'GHSA-low0-low0-low0', 'low', 'new and low')
    expect(statuses(report(fresh), 'moderate')).toEqual({ jose: 'below' })
    expect(statuses(report(fresh), 'low')).toEqual({ jose: 'blocking' })
  })

  it('matches by advisory id: a second advisory for glob is new', () => {
    const second = advisory(2, 'glob', 'GHSA-xxxx-yyyy-zzzz', 'high', 'another one')
    const judged = judge(report(GLOB, second)).judged
    expect(judged.map((a) => [a.id, a.status])).toEqual([
      ['GHSA-3g3m-2fjr-6pw4', 'allowed'],
      ['GHSA-xxxx-yyyy-zzzz', 'blocking'],
    ])
  })

  it('does not allow the known id on another package', () => {
    const elsewhere = advisory(3, 'other-glob', 'GHSA-3g3m-2fjr-6pw4', 'high', 'same id')
    expect(statuses(report(elsewhere))).toEqual({ 'other-glob': 'blocking' })
  })

  it.each([
    ['critical', 'blocking'],
    ['high', 'blocking'],
    ['moderate', 'blocking'],
    ['low', 'blocking'],
    ['info', 'blocking'],
    ['unheard-of', 'blocking'],
  ])('a new %s advisory fails with the default threshold', (severity, status) => {
    const fresh = advisory(4, 'jose', 'GHSA-aaaa-bbbb-cccc', severity, 'new')
    expect(statuses(report(fresh))).toEqual({ jose: status })
  })

  it.each([
    ['moderate', 'critical', 'blocking'],
    ['moderate', 'moderate', 'blocking'],
    ['moderate', 'low', 'below'],
    ['high', 'moderate', 'below'],
    ['high', 'high', 'blocking'],
    ['critical', 'high', 'below'],
    // An unknown severity cannot be shown to be harmless, whatever the threshold.
    ['critical', 'unheard-of', 'blocking'],
  ])('with --min-severity %s a new %s advisory is %s', (minSeverity, severity, status) => {
    const fresh = advisory(4, 'jose', 'GHSA-aaaa-bbbb-cccc', severity, 'new')
    expect(statuses(report(fresh), minSeverity)).toEqual({ jose: status })
  })

  it('names an allowed advisory npm no longer reports', () => {
    expect(judge(report(DEEPMERGE)).stale.map((entry) => entry.id)).toEqual([
      'GHSA-3g3m-2fjr-6pw4',
      'GHSA-g3hv-75wg-m249',
    ])
    expect(judge(TODAY).stale).toEqual([])
  })

  it('throws for npm’s error report and for an unknown threshold', () => {
    expect(() =>
      judge({ error: { code: 'ENOTFOUND', summary: 'request to the registry failed' } }),
    ).toThrow('npm audit failed: ENOTFOUND request to the registry failed')
    expect(() => judge(TODAY, { minSeverity: 'severe' })).toThrow('unknown severity')
  })

  it('takes another allow-list', () => {
    const own = [{ id: 'GHSA-gcqx-w48m-w2h4', name: 'deepmerge', reason: 'build time only' }]
    const result = judge(TODAY, { allowed: own })
    expect(Object.fromEntries(result.judged.map((a) => [a.name, a.status]))).toEqual({
      glob: 'blocking',
      deepmerge: 'allowed',
      minimatch: 'blocking',
    })
  })
})

describe('formatAudit', () => {
  it('writes a line per advisory and the verdict', () => {
    const text = formatAudit(judge(TODAY), 'info')
    expect(text).toContain('allowed        moderate  glob: Glob: AbortSignal cancellation bypass')
    expect(text).toContain('allowed        low       deepmerge: deepmerge mergeObject()')
    expect(text.split('\n').at(-1)).toBe('audit:prod: no advisory that is not allowed (3 reported)')
  })

  it('links the new advisories in the verdict', () => {
    const fresh = advisory(4, 'jose', 'GHSA-aaaa-bbbb-cccc', 'high', 'new')
    const text = formatAudit(judge(report(fresh)), 'info')
    expect(text).toContain('NEW')
    expect(text.split('\n').at(-1)).toBe(
      'audit:prod: 1 advisory(ies) that are not allowed: https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
    )
  })

  it('marks an advisory below a threshold that was set on purpose', () => {
    const fresh = advisory(5, 'jose', 'GHSA-low0-low0-low0', 'low', 'new and low')
    const text = formatAudit(judge(report(fresh), { minSeverity: 'high' }), 'high')
    expect(text).toContain('below high     low       jose: new and low')
  })

  it('tells the operator to drop a stale entry', () => {
    expect(formatAudit(judge(report()), 'info')).toContain(
      'npm no longer reports GHSA-3g3m-2fjr-6pw4 (glob): remove it from ALLOWED',
    )
  })
})

describe('run', () => {
  it('exits 0 for the report of 2026-11-01 and its allow-list', () => {
    const result = call(json(TODAY))
    expect(result.code).toBe(0)
    expect(result.out).toContain('glob')
    expect(result.err).toBe('')
  })

  it('exits 1 for a new advisory of any severity, unless it is below a threshold set on purpose', () => {
    const fresh = advisory(4, 'jose', 'GHSA-aaaa-bbbb-cccc', 'high', 'new')
    const low = advisory(5, 'jose', 'GHSA-low0-low0-low0', 'low', 'new and low')
    expect(call(json(report(GLOB, fresh))).code).toBe(1)
    expect(call(json(report(GLOB, low))).code).toBe(1)
    expect(call(json(report(GLOB, low)), ['--min-severity', 'moderate']).code).toBe(0)
    expect(call(json(report(GLOB, fresh)), ['--min-severity', 'moderate']).code).toBe(1)
  })

  it('exits 0 for a clean report', () => {
    expect(call(json({ vulnerabilities: {} })).code).toBe(0)
  })

  it('exits 2 when the audit could not be read: an audit that did not run does not pass', () => {
    expect(call(() => 'not json').code).toBe(2)
    expect(call(() => '').code).toBe(2)
    expect(call(json({ error: { code: 'ENOTFOUND', summary: 'offline' } })).code).toBe(2)
    expect(call(json({ metadata: {} })).code).toBe(2)
    const thrown = call(() => {
      throw new Error('npm audit printed nothing')
    })
    expect(thrown.code).toBe(2)
    expect(thrown.err).toContain('could not audit: npm audit printed nothing')
    expect(thrown.out).toBe('')
  })

  it('exits 2 for arguments it does not know', () => {
    expect(call(json(TODAY), ['--fix']).code).toBe(2)
    expect(call(json(TODAY), ['--min-severity']).code).toBe(2)
    expect(call(json(TODAY), ['--min-severity', 'severe']).err).toContain('unknown severity')
  })
})
