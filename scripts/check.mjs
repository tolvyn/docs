// Run by the build, on what it made: a site that fails any of these is not published.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

const dist = '.vitepress/dist'
const read = (f) => readFileSync(f, 'utf8')
const sha256 = (s, as) => createHash('sha256').update(s).digest(as)
const bad = []
const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => `${f.parentPath}/${f.name}`.slice(dist.length))
const pages = files.filter((f) => f.endsWith('.html') && f !== '/404.html')
const site = pages.map((f) => f.replace(/(\/)index\.html$|\.html$/, '$1')) // their addresses

// Where an address leads, as Cloudflare Pages serves it: _redirects first, then the file. A page's address, or null.
// A rule with a * can be made to carry another host (/docs//evil.example), so none has one.
const rules = read(`${dist}/_redirects`).trim().split('\n').map((l) => {
  const [, from, to, status] = l.match(/^(\/[^ *]*) (\/(?!\/)[^ ]*) (200|301)$/) ?? []
  if (!from) bad.push(`_redirects: not a rule this site allows: ${l}`)
  return [new RegExp(`^${(from ?? '').replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), to, status]
})
const held = (path) => (site.includes(path) ? path : null)
function serve(path, steps = 0) {
  for (const [from, to, status] of rules) {
    const found = path.match(from)
    if (!found) continue
    const next = to.replace(/:(\w+)/g, (_, name) => found.groups[name])
    return status === '200' ? held(next) : steps < 3 ? serve(next, steps + 1) : null
  }
  return held(path)
}

// 1. Every page of SUMMARY.md is built, and no other.
const listed = read('SUMMARY.md').match(/^\* \[.+\]\(.+\.md\)$/gm).length
if (pages.length !== listed) bad.push(`${pages.length} pages built, ${listed} in SUMMARY.md`)
for (const f of readdirSync('.', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md') && !/node_modules|^(SUMMARY\.md$|gtm\/)/.test(f)))
  if (!read('SUMMARY.md').includes(`](${f})`)) bad.push(`${f} is not in SUMMARY.md`)

// 2. Every link leads to a page and, where it names one, to a heading.
const ids = Object.fromEntries(pages.map((f, i) => [site[i], new Set([...read(dist + f).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))]))
for (const [i, f] of pages.entries())
  for (const [, href] of read(dist + f).matchAll(/<a [^>]*?href="([^"]*)"/g)) {
    if (/^(https|mailto):/.test(href)) continue
    const [path, id] = href.split('#')
    const at = path ? serve(path) : site[i]
    if (at === null) bad.push(`${f} links to ${href}: no such page`)
    else if (id && !ids[at].has(decodeURIComponent(id))) bad.push(`${f} links to ${href}: no such heading`)
  }

// 3. Every address the docs have answered at still leads to its page, and from now on every page's address is one of them.
const known = read('scripts/addresses.txt').trim().split('\n').map((l) => l.split(' '))
for (const [from, to] of known) if (serve(from) !== to) bad.push(`${from} leads to ${serve(from)}, not to ${to}`)
for (const p of site) if (!known.some(([from]) => from === p)) bad.push(`${p} is a new address: add it to scripts/addresses.txt`)

// 4. Nothing is loaded that the site does not hold, so nothing from another host.
for (const f of files.filter((f) => f.endsWith('.html'))) {
  const html = read(dist + f)
  for (const [tag] of html.matchAll(/<(?!a )[a-z]+ [^>]*>/g))
    for (const [, at] of tag.matchAll(/ (?:src|srcset|href|poster|data|action|formaction)="([^"]*)"/g))
      if (!files.includes(at)) bad.push(`${f} loads what the site does not hold: ${tag}`)
  if (/<[a-z][^>]* (style|on[a-z]+)="|<style/.test(html)) bad.push(`${f} has an inline style or handler, which the policy refuses`)
}
for (const f of files.filter((f) => f.endsWith('.css')))
  for (const [rule, at] of read(dist + f).matchAll(/@import[^;]*|url\(["']?([^"')]*)[^)]*\)/g))
    if (!files.includes(at)) bad.push(`${f} loads what the site does not hold: ${rule.slice(0, 100)}`)

// 5. The headers are the ones approved, and the policy in them knows each inline script there is. Nothing is kept in the
// reader's browser but VitePress' light/dark choice: by one of those scripts and the storage helpers of its framework.
const approved = '6f55dc4c039927f0af31408079a6ebd8376b7c3e4dd9b021f84e03435f405b51' // sha256 of public/_headers
const headers = read(`${dist}/_headers`)
if (sha256(headers, 'hex') !== approved) bad.push('_headers is not the file that was approved')
for (const f of files.filter((f) => f.endsWith('.html')))
  for (const [, script] of read(dist + f).matchAll(/<script(?![^>]*\ssrc=)[^>]*>([^]*?)<\/script>/g))
    if (!headers.includes(` 'sha256-${sha256(script, 'base64')}'`)) bad.push(`${f} has an inline script the policy does not know: ${script.slice(0, 80)}`)
for (const f of files.filter((f) => f.endsWith('.js'))) {
  const keeps = (read(dist + f).match(/\.cookie\b|cookieStore|indexedDB|localStorage|sessionStorage|serviceWorker|caches\./g) ?? []).sort().join()
  if (keeps !== (f.startsWith('/assets/chunks/framework.') ? 'localStorage,sessionStorage' : '')) bad.push(`${f} can keep something in the reader's browser: ${keeps}`)
}

for (const b of bad) console.error('  ' + b)
console.log(bad.length ? `CHECK FAILED: ${bad.length}` : `check: ${pages.length} pages; every link, heading and old address leads to its page`)
process.exit(bad.length ? 1 : 0)
