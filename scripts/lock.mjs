// Run before any package's code: each is at one exact version, from npm's registry under its own name, with its hash.
import { existsSync, readFileSync } from 'node:fs'

const bad = []
if (existsSync('npm-shrinkwrap.json')) bad.push('npm-shrinkwrap.json: npm would install from it and not from package-lock.json')
if (readFileSync('.npmrc', 'utf8') !== 'ignore-scripts=true\nsave-exact=true\n') bad.push('.npmrc: not the two lines approved')
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
for (const [name, v] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies }))
  if (!/^\d+\.\d+\.\d+$/.test(v)) bad.push(`package.json: ${name} at ${v}, not one version`)
for (const [path, p] of Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages)) {
  const name = path.split('node_modules/').at(-1)
  if (path && !(/^sha512-[A-Za-z0-9+/]{86}==$/.test(p.integrity) && p.resolved === `https://registry.npmjs.org/${name}/-/${name.split('/').at(-1)}-${p.version}.tgz`))
    bad.push(`package-lock.json: ${path} has no hash of its own, or is not ${name} from npm`)
}
for (const b of bad) console.error('  ' + b)
if (bad.length) { console.error(`LOCKFILE REFUSED: ${bad.length}`); process.exit(1) }
