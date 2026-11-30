import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changeRecipe, findInMap, list, mainCheckout, mapProblems, mergeDirs, parseArgs, parseRemote, repoPath, resolveNames, usedBy } from './home.mjs'

test('parseRemote reads the repo name from https and ssh remotes of the org', () => {
  assert.equal(parseRemote('https://github.com/JesusFilm/core.git'), 'core')
  assert.equal(parseRemote('git@github.com:JesusFilm/forge.git'), 'forge')
  assert.equal(parseRemote('https://github.com/jesusfilm/behindthejersey.org'), 'behindthejersey.org')
  assert.equal(parseRemote('ssh://git@github.com/JesusFilm/Daily-Bible-Pause.git\n'), 'Daily-Bible-Pause')
})

test('parseRemote ignores other owners, other hosts and empty input', () => {
  assert.equal(parseRemote('https://github.com/someone/core.git'), null)
  assert.equal(parseRemote('https://gitlab.com/JesusFilm/core.git'), null)
  assert.equal(parseRemote(''), null)
})

test('parseArgs collects positionals, values, =values, repeats and bare flags', () => {
  const args = parseArgs(['core', '--root', '/a', '--root=/b', '--json', '--repos', 'core,forge', 'forge'])
  assert.deepEqual(args._, ['core', 'forge'])
  assert.deepEqual(args.flags.root, ['/a', '/b'])
  assert.deepEqual(args.flags.json, ['true'])
  assert.deepEqual(list(args.flags, 'repos'), ['core', 'forge'])
  assert.deepEqual(list(args.flags, 'absent'), [])
})

test('resolveNames returns the catalogue spelling once and reports unknown names', () => {
  const catalog = [{ name: 'core' }, { name: 'Daily-Bible-Pause' }]
  assert.deepEqual(resolveNames(['CORE', 'daily-bible-pause', 'core', 'nope'], catalog), {
    known: ['core', 'Daily-Bible-Pause'],
    unknown: ['nope'],
  })
})

test('repoPath uses the root unless the profile records another folder', () => {
  const profile = { root: '/dev', paths: { stemlab: '/dev/CaptainStems' } }
  assert.equal(repoPath(profile, 'core'), join('/dev', 'core'))
  assert.equal(repoPath(profile, 'stemlab'), '/dev/CaptainStems')
})

test('mergeDirs replaces what the tool wrote before and keeps the developer\'s own entries', () => {
  assert.deepEqual(mergeDirs(['/mine', '/dev/core', '/dev/forge'], ['/dev/core', '/dev/forge'], ['/dev/core']), ['/mine', '/dev/core'])
  assert.deepEqual(mergeDirs([], [], ['/dev/core', '/dev/core']), ['/dev/core'])
  assert.deepEqual(mergeDirs(['/mine', '/dev/core'], ['/dev/core'], []), ['/mine'])
})

test('changeRecipe gives a worktree command or an in-clone branch command', () => {
  assert.match(changeRecipe('worktree').join('\n'), /worktree add <path>\.worktrees\/<branch>/)
  assert.match(changeRecipe('branch').join('\n'), /switch -c <branch> origin\/<default>/)
})

test('mainCheckout is the folder holding .git, from the main checkout or any worktree', () => {
  assert.equal(mainCheckout(join('/dev', 'home', '.git') + '\n', '/wt'), join('/dev', 'home'))
  assert.equal(mainCheckout('/srv/home.git', '/wt'), '/wt')
  assert.equal(mainCheckout(null, '/wt'), '/wt')
})

const mapCatalog = [
  { name: 'core', about: 'GraphQL supergraph and the media API', map: 'GLOSSARY-MAP.md', terms: ['NextSteps', 'media API'] },
  { name: 'forge', about: 'Watch', terms: ['Watch'], uses: [{ repo: 'core', how: 'Core Sync reads the gateway.' }] },
  { name: 'phoebe', about: 'Software factory' },
]

test('findInMap prefers an exact repo or term, else matches names, terms and about lines', () => {
  assert.deepEqual(findInMap(mapCatalog, 'nextsteps').map((entry) => entry.name), ['core'])
  assert.deepEqual(findInMap(mapCatalog, 'FORGE').map((entry) => entry.name), ['forge'])
  assert.deepEqual(findInMap(mapCatalog, 'supergraph').map((entry) => entry.name), ['core'])
  assert.deepEqual(findInMap(mapCatalog, 'nothing like it'), [])
})

test('usedBy lists the repos that use a repo, with how', () => {
  assert.deepEqual(usedBy(mapCatalog, 'core'), [{ repo: 'forge', how: 'Core Sync reads the gateway.' }])
  assert.deepEqual(usedBy(mapCatalog, 'phoebe'), [])
})

test('mapProblems catches unknown or self uses, missing how, shared terms and absolute map paths', () => {
  assert.deepEqual(mapProblems(mapCatalog), [])
  assert.deepEqual(mapProblems([
    { name: 'a', map: '/abs.md', terms: ['X'], uses: [{ repo: 'a', how: 'h' }, { repo: 'gone', how: 'h' }] },
    { name: 'b', terms: ['x'], uses: [{ repo: 'a' }] },
  ]), [
    'a: map is a path inside the repo',
    'a: uses itself',
    'a: uses gone, which is not in repos.json',
    'b: term "x" also belongs to a',
    'b: uses a without saying how',
  ])
})

test('repos.json has no map problems', () => {
  const catalog = JSON.parse(readFileSync(new URL('../repos.json', import.meta.url), 'utf8'))
  assert.deepEqual(mapProblems(catalog), [])
})
