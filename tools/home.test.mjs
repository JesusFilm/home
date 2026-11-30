import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { changeRecipe, list, mainCheckout, mergeDirs, parseArgs, parseRemote, repoPath, resolveNames } from './home.mjs'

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
