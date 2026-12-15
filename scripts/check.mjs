// Run by the build, on what it made: a site that fails any of these is not published.
//   node scripts/check.mjs
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const dist = '.vitepress/dist'
const read = (f) => readFileSync(f, 'utf8')
const bad = []
const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => `${f.parentPath}/${f.name}`.slice(dist.length))
const pages = files.filter((f) => f.endsWith('.html') && f !== '/404.html')

// Where an address leads, as Cloudflare Pages serves it: _redirects first, then the file. A page's path, or null.
const redirects = read(`${dist}/_redirects`).trim().split('\n').map((l) => l.split(' '))
function serve(path, steps = 0) {
  for (const [from, to] of redirects) {
    const at = from.endsWith('/*') ? path.startsWith(from.slice(0, -1)) : path === from
    if (at && steps < 2) return serve(to.replace(':splat', path.slice(from.length - 1)), steps + 1)
    if (at) return null
  }
  const file = path.endsWith('/') ? `${path}index.html` : `${path}.html`
  if (files.includes(file)) return path
  return files.includes(`${path}/index.html`) ? `${path}/` : null
}

// 1. Every page of SUMMARY.md is built, and no other.
const listed = read('SUMMARY.md').match(/^\* \[.+\]\(.+\.md\)$/gm).length
const site = JSON.parse(read('package.json')) && pages.map((f) => f.replace(/(index)?\.html$/, ''))
if (pages.length !== listed) bad.push(`${pages.length} pages built, ${listed} in SUMMARY.md`)
for (const f of readdirSync('.', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md') && !/node_modules|^(SUMMARY\.md$|gtm\/)/.test(f)))
  if (!read('SUMMARY.md').includes(`](${f})`)) bad.push(`${f} is not in SUMMARY.md`)

// 2. Every link leads to a page and, where it names one, to a heading; 4. no page loads anything from another host.
const ids = Object.fromEntries(pages.map((f, i) => [site[i], new Set([...read(dist + f).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))]))
for (const [i, f] of pages.entries()) {
  const html = read(dist + f)
  for (const [, href] of html.matchAll(/<a [^>]*?href="([^"]*)"/g)) {
    if (/^(https|mailto):/.test(href)) continue
    const [path, id] = href.split('#')
    const page = path ? serve(path) : site[i]
    if (page === null) bad.push(`${f} links to ${href}: no such page`)
    else if (id && !ids[page].has(decodeURIComponent(id))) bad.push(`${f} links to ${href}: no such heading`)
  }
  for (const [tag, at] of html.matchAll(/<(?!a )[a-z]+ [^>]*?(?:src|href|srcset|data|action|poster)="([^"]*)"[^>]*>/g))
    if (!at.startsWith('/') || at.startsWith('//') || !files.includes(at)) bad.push(`${f} loads what the site does not hold: ${tag}`)
  if (/<[a-z][^>]* (style|on[a-z]+)="|<style/.test(html)) bad.push(`${f} has an inline style or handler, which the policy refuses`)
}
for (const f of files.filter((f) => f.endsWith('.css')))
  for (const [m, at] of read(dist + f).matchAll(/@import[^;]*|url\(["']?([^"')]*)[^)]*\)/g)) if (!files.includes(at)) bad.push(`${f} loads what the site does not hold: ${m.slice(0, 100)}`)

// 3. Every address the docs have answered at still leads to its page.
for (const l of read('scripts/addresses.txt').trim().split('\n')) {
  const [from, page] = l.split(' ')
  if (serve(from) !== page) bad.push(`${from} leads to ${serve(from)}, not to ${page}`)
}

// 5. The policy allows each inline script by its hash, every script of the site, and nothing else.
const policy = read(`${dist}/_headers`).match(/^ {2}Content-Security-Policy: (.*)$/m)?.[1] ?? ''
const used = new Set()
for (const f of files.filter((f) => f.endsWith('.html')))
  for (const [, script] of read(dist + f).matchAll(/<script(?![^>]*\ssrc=)[^>]*>([^]*?)<\/script>/g))
    used.add(`'sha256-${createHash('sha256').update(script).digest('base64')}'`)
const want = `default-src 'none'; script-src 'self' ${[...used].sort().join(' ')}; connect-src 'self'; style-src 'self'; img-src 'self'; ` +
  "font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
if (policy !== want) bad.push(`the policy is\n    ${policy}\n  and not\n    ${want}`)

// 6. Every package is at one exact version, from npm's registry, with its hash.
const pkg = JSON.parse(read('package.json'))
for (const [name, v] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies }))
  if (!/^\d+\.\d+\.\d+$/.test(v)) bad.push(`package.json: ${name} at ${v}, not one version`)
for (const [name, p] of Object.entries(JSON.parse(read('package-lock.json')).packages))
  if (name && !(/^sha512-/.test(p.integrity) && p.resolved?.startsWith('https://registry.npmjs.org/'))) bad.push(`package-lock.json: ${name} has no hash, or is not from npm`)

if (!existsSync(`${dist}/404.html`)) bad.push('no 404 page')
for (const b of bad) console.error('  ' + b)
console.log(bad.length ? `CHECK FAILED: ${bad.length}` : `check: ${pages.length} pages; every link, heading and old address leads to its page`)
process.exit(bad.length ? 1 : 0)
