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
// What a reader types must never become another host, as it did at /docs//evil.example and /docs/$'/evil.example: a target is
// plain letters, with one placeholder at its very end at most, and no rule has a *. It is filled with replaceAll, $' and all,
// as Cloudflare does.
const rules = read(`${dist}/_redirects`).trim().split('\n').map((l) => {
  const [, from, to, status] = l.match(/^(\/[a-z0-9/-]*(?::page)?) (\/|(?:\/[a-z0-9-]+)+(?:\/(?::page)?)?) (200|301)$/) ?? []
  if (!from) bad.push(`_redirects: not a rule this site allows: ${l}`)
  return [new RegExp(`^${(from ?? '').replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), to, status]
})
const held = (path) => (site.includes(path) ? path : null)
function serve(path, steps = 0) {
  for (const [from, to, status] of rules) {
    const found = path.match(from)
    if (!found) continue
    const next = Object.entries(found.groups ?? {}).reduce((s, [name, value]) => s.replaceAll(`:${name}`, value), to)
    return status === '200' ? held(next) : steps < 3 ? serve(next, steps + 1) : null
  }
  return held(path)
}

// 1. Every page of SUMMARY.md is built, and no other.
const listed = read('SUMMARY.md').match(/^\* \[.+\]\(.+\.md\)$/gm).length
if (pages.length !== listed) bad.push(`${pages.length} pages built, ${listed} in SUMMARY.md`)
for (const f of readdirSync('.', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md') && !/node_modules|^(SUMMARY\.md$|gtm\/)/.test(f)))
  if (!read('SUMMARY.md').includes(`](${f})`)) bad.push(`${f} is not in SUMMARY.md`)
  else if (/^\uFEFF?---/.test(read(f))) bad.push(`${f} has front matter, which can add a script or a redirect to the page`)
  else if (read(f).replace(/^```[^]*?^```/gm, '').replace(/`[^`\n]*`/g, '').includes('{{')) bad.push(`${f} has {{ outside code, which is run and not shown`)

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

// 3. Every address the docs have answered at still leads to its page, alone and under /docs; from now on every page's address
// is one of them; and no redirect leads nowhere.
const known = read('scripts/addresses.txt').trim().split('\n').map((l) => l.split(' '))
for (const [from, to] of known)
  for (const at of from.split('/').length > 2 && !from.startsWith('/docs/') ? [from, `/docs${from}`] : [from])
    if (serve(at) !== to) bad.push(`${at} leads to ${serve(at)}, not to ${to}: see public/_redirects`)
for (const p of site) if (!known.some(([from]) => from === p)) bad.push(`${p} is a new address: add it to scripts/addresses.txt`)
for (const [, from] of read(`${dist}/_redirects`).matchAll(/^(\/[^ :]*) /gm)) if (serve(from) === null) bad.push(`_redirects: ${from} leads to no page`)

// 4. Nothing is loaded that the site does not hold, so nothing from another host; and there is nothing for Cloudflare to run.
for (const f of files) if (!/^\/(_headers|_redirects|(?!_).+\.(html|css|js|json|svg|png|jpg|webp|woff2|xml))$/.test(f)) bad.push(`${f} is no kind of file this site has`)
for (const f of readdirSync('.')) if (/^(functions|wrangler\..+)$/.test(f)) bad.push(`${f} would run on Cloudflare's servers`)
for (const f of files.filter((f) => f.endsWith('.html'))) {
  const html = read(dist + f)
  for (const [tag] of html.matchAll(/<(?!a )[a-z]+ [^>]*>/g))
    for (const [, at] of tag.matchAll(/ (?:src|srcset|href|poster|data|action|formaction)="([^"]*)"/g))
      if (!files.includes(at)) bad.push(`${f} loads what the site does not hold: ${tag}`)
  if (/<[a-z][^>]* (style|on[a-z]+)="|<style/.test(html)) bad.push(`${f} has an inline style or handler, which the policy refuses`)
  if (/http-equiv/i.test(html)) bad.push(`${f} has a meta tag that acts as a header: it could send the reader elsewhere`)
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
