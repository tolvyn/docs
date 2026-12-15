import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { posix, relative } from 'node:path'
import { defineConfig } from 'vitepress'

// SUMMARY.md is the one list of pages. A page's address is its group's name and its file's: the ones the docs have always had.
const address: Record<string, string> = {}
const sidebar: { text: string; items: { text: string; link: string }[] }[] = []
for (const line of readFileSync('SUMMARY.md', 'utf8').split('\n')) {
  const group = line.match(/^## (.+)$/)
  const page = line.match(/^\* \[(.+)\]\((.+)\.md\)$/)
  if (group) sidebar.push({ text: group[1], items: [] })
  else if (page) {
    const at = sidebar.at(-1)!
    const name = page[2] === 'README' ? 'index' : at.text.toLowerCase().replace(/ /g, '-') + '/' + posix.basename(page[2])
    address[page[2] + '.md'] = name + '.md'
    at.items.push({ text: page[1], link: '/' + name.replace(/(^|\/)index$/, '$1') })
  } else if (line.trim() && !line.startsWith('# ')) throw new Error(`SUMMARY.md, a line that is no group and no page: ${line}`)
}

// The site's policy allows no inline style, so a highlighted word gets a class, and its colours go in code.css.
const colours = new Map<string, string>()
const withClass = {
  name: 'colours-as-classes',
  enforce: 'post' as const,
  span(node: any) { classed(this, node) },
  pre(node: any) { classed(this, node) },
}
function classed(shiki: any, node: any) {
  const style = node.properties.style
  if (!style) return
  const name = 'c' + createHash('sha256').update(style).digest('hex').slice(0, 6)
  colours.set(name, style)
  delete node.properties.style
  shiki.addClassToHast(node, name)
}

// GitHub's rule for a heading's anchor: punctuation dropped, each space a hyphen.
const slugify = (s: string) => s.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-')

export default defineConfig({
  title: 'TOLVYN Docs',
  description: 'How to connect, meter and budget AI calls with TOLVYN.',
  lang: 'en',
  cleanUrls: true,
  metaChunk: true, // the site's data in a file, not inline
  rewrites: address,
  srcExclude: ['SUMMARY.md', 'gtm/**'],
  appearance: { disableTransition: false }, // else light and dark write a <style> of their own, which the policy refuses
  sitemap: { hostname: 'https://docs.tolvyn.io' },
  head: [['link', { rel: 'stylesheet', href: '/code.css' }]],
  themeConfig: {
    sidebar,
    outline: [2, 3],
    nav: [{ text: 'tolvyn.io', link: 'https://tolvyn.io' }, { text: 'Dashboard', link: 'https://app.tolvyn.io' }],
    search: { provider: 'local', options: { disableDetailedView: true, disableQueryPersistence: true } },
  },
  markdown: {
    anchor: { slugify },
    codeTransformers: [withClass],
    config(md) {
      // A link to another page's file becomes that page's address.
      const open = md.renderer.rules.link_open!
      md.renderer.rules.link_open = (tokens, i, options, env, self) => {
        const link = tokens[i].attrGet('href')!.match(/^(?![a-z]+:|[/#])([^#]+)\.md(#.*)?$/)
        if (link) {
          const file = posix.join(posix.dirname(relative(process.cwd(), env.realPath ?? env.path)), link[1] + '.md')
          if (!address[file]) throw new Error(`${env.realPath} links to ${file}, which is not in SUMMARY.md`)
          tokens[i].attrSet('href', '/' + address[file].replace(/(^|\/)index\.md$|\.md$/, '$1') + (link[2] ?? ''))
        }
        return open(tokens, i, options, env, self)
      }
    },
  },
  vite: {
    plugins: [{
      // The search box would keep a setting in the reader's browser; ours has no such setting, so it keeps nothing.
      name: 'search-keeps-nothing',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('VPLocalSearchBox.vue')) return
        const kept = /useLocalStorage\(\s*'vitepress:local-search-detailed-list',/
        if (!kept.test(code)) throw new Error('VPLocalSearchBox.vue has changed: see what its search keeps in the browser')
        return code.replace(kept, 'ref(')
      },
    }],
  },
  // VitePress' own two inline styles: the first goes in code.css, the second is set by its script when it is needed.
  transformHtml: (html) => html.replace(/ style="(position:relative|--vp-vh:0px);"/g, ''),
  buildEnd({ outDir }) {
    writeFileSync(`${outDir}/code.css`, '.vp-doc{position:relative}\n' +
      '.vp-doc hr+h2{border-top:0;margin-top:0;padding-top:0}\n' + // the docs draw a line before a section themselves
       [...colours].sort().map(([name, style]) => `.${name}{${style}}\n`).join(''))
    // The theme's small icons are images inside its stylesheet, which the policy refuses: each becomes a file.
    for (const f of readdirSync(`${outDir}/assets`).filter((f) => f.endsWith('.css'))) {
      const css = readFileSync(`${outDir}/assets/${f}`, 'utf8')
      writeFileSync(`${outDir}/assets/${f}`, css.replace(/url\("data:image\/svg\+xml,([^"]+)"\)/g, (_, svg) => {
        const icon = `icon.${createHash('sha256').update(svg).digest('hex').slice(0, 8)}.svg`
        writeFileSync(`${outDir}/assets/${icon}`, decodeURIComponent(svg).trim())
        return `url(/assets/${icon})`
      }))
    }
    // Each inline script the build writes is allowed by its hash, and no other.
    const hashes = new Set<string>()
    for (const f of readdirSync(outDir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.html')))
      for (const [, script] of readFileSync(`${outDir}/${f}`, 'utf8').matchAll(/<script(?![^>]*\ssrc=)[^>]*>([^]*?)<\/script>/g))
        hashes.add(`'sha256-${createHash('sha256').update(script).digest('base64')}'`)
    const headers = readFileSync(`${outDir}/_headers`, 'utf8')
    if (headers.split('INLINE_SCRIPTS').length !== 2) throw new Error('_headers must name INLINE_SCRIPTS once')
    writeFileSync(`${outDir}/_headers`, headers.replace('INLINE_SCRIPTS', [...hashes].sort().join(' ')))
  },
})
