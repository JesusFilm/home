#!/usr/bin/env node
// The home repo's helper: which JesusFilm repos this developer works in, where
// they are on this machine, and what state they are in. Zero dependencies; Node 22+.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ORG = 'JesusFilm'
export const AREAS = ['platform', 'product', 'site', 'media', 'agents', 'engineering']
export const CHANGES = ['worktree', 'branch']
// `check` calls an org repo live when its default branch has at least this many commits in LIVE_DAYS.
const LIVE_COMMITS = 5
const LIVE_DAYS = 90

const HOME = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// One developer's files live in the main checkout, so every worktree of this repo shares them.
const MAIN = mainCheckout(run('git', ['-C', HOME, 'rev-parse', '--path-format=absolute', '--git-common-dir']), HOME)
const PROFILE = join(MAIN, '.home', 'me.json')
const CLAUDE_LOCAL = join(MAIN, '.claude', 'settings.local.json')
const SELF = 'node tools/home.mjs'

// ---------- pure helpers (tested in home.test.mjs) ----------

/** Repo name when `url` is a GitHub remote in `org`, else null. */
export function parseRemote(url, org = ORG) {
  const match = /github\.com[:/]+([^/]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim())
  return match && match[1].toLowerCase() === org.toLowerCase() ? match[2] : null
}

/** The main checkout from `git rev-parse --git-common-dir`: the folder holding `.git`, else `fallback`. */
export function mainCheckout(commonDir, fallback) {
  const dir = commonDir?.trim()
  return dir && basename(dir) === '.git' ? dirname(dir) : fallback
}

/** `--key value`, `--key=value` and bare `--key`; a repeated key collects every value. */
export function parseArgs(argv) {
  const args = { _: [], flags: {} }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      args._.push(arg)
      continue
    }
    const eq = arg.indexOf('=')
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
    let value = 'true'
    if (eq !== -1) value = arg.slice(eq + 1)
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) value = argv[++i]
    ;(args.flags[key] ??= []).push(value)
  }
  return args
}

/** Every value of a flag, with comma-separated values split. */
export function list(flags, key) {
  return (flags[key] ?? []).flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean)
}

/** Map names to their catalogue spelling, ignoring case. */
export function resolveNames(names, catalog) {
  const known = [], unknown = []
  for (const name of names) {
    const entry = catalog.find((repo) => repo.name.toLowerCase() === name.toLowerCase())
    if (!entry) unknown.push(name)
    else if (!known.includes(entry.name)) known.push(entry.name)
  }
  return { known, unknown }
}

export function repoPath(profile, name) {
  return profile.paths?.[name] ?? join(profile.root, name)
}

/** The directory list after replacing the entries this tool wrote last time with `next`. */
export function mergeDirs(existing, previouslyWired, next) {
  const kept = existing.filter((dir) => !previouslyWired.includes(dir))
  return [...new Set([...kept, ...next])]
}

export function changeRecipe(changes) {
  return changes === 'branch'
    ? [
        'In the clone, when it is clean and on its default branch (otherwise ask the developer):',
        '  git -C <path> fetch origin',
        '  git -C <path> switch -c <branch> origin/<default>',
      ]
    : [
        'In a new worktree, so the clone stays on its default branch:',
        '  git -C <path> fetch origin',
        '  git -C <path> worktree add <path>.worktrees/<branch> -b <branch> origin/<default>',
      ]
}

/**
 * What is wrong with the catalogue's map fields: `map` (the repo's own context map, a path inside it),
 * `terms` (org words that mean this repo) and `uses` ({ repo, how }: repos a change can break this one from).
 */
export function mapProblems(catalog) {
  const problems = []
  const owner = {}
  for (const entry of catalog) {
    if (entry.map !== undefined && (typeof entry.map !== 'string' || !entry.map || entry.map.startsWith('/'))) {
      problems.push(`${entry.name}: map is a path inside the repo`)
    }
    for (const term of entry.terms ?? []) {
      const key = term.toLowerCase()
      if (owner[key] && owner[key] !== entry.name) problems.push(`${entry.name}: term "${term}" also belongs to ${owner[key]}`)
      owner[key] ??= entry.name
    }
    for (const use of entry.uses ?? []) {
      if (!catalog.some((other) => other.name === use.repo)) problems.push(`${entry.name}: uses ${use.repo}, which is not in repos.json`)
      if (use.repo === entry.name) problems.push(`${entry.name}: uses itself`)
      if (!use.how) problems.push(`${entry.name}: uses ${use.repo} without saying how`)
    }
  }
  return problems
}

/** Catalogue entries a query names: a repo or term exactly, else every repo whose name, terms or about contain it. */
export function findInMap(catalog, query) {
  const q = query.toLowerCase()
  const exact = catalog.filter((entry) => entry.name.toLowerCase() === q || (entry.terms ?? []).some((term) => term.toLowerCase() === q))
  if (exact.length) return exact
  return catalog.filter((entry) => [entry.name, entry.about, ...(entry.terms ?? [])].some((text) => text?.toLowerCase().includes(q)))
}

/** The repos that list `name` in their `uses`, each with how. */
export function usedBy(catalog, name) {
  return catalog.flatMap((entry) => (entry.uses ?? []).filter((use) => use.repo === name).map((use) => ({ repo: entry.name, how: use.how })))
}

// ---------- the machine ----------

function run(cmd, args, cwd) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (error) {
    run.lastError = String(error.stderr ?? error.message).trim()
    return null
  }
}

function fail(message, code = 1) {
  console.error(message)
  process.exit(code)
}

function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
}

const loadCatalog = () => readJson(join(HOME, 'repos.json'), [])
const loadProfile = () => readJson(PROFILE, null)
const slashes = (path) => path.replaceAll('\\', '/')

function requireProfile() {
  const profile = loadProfile()
  if (!profile) fail(`No profile on this machine. Run the setup-jfp-home skill (or \`${SELF} init\`).`, 2)
  return profile
}

/** Clones of `ORG` repos directly under each root. A worktree (`.git` is a file) is not a clone. */
function scanClones(roots) {
  const clones = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    for (const entry of readdirSync(root)) {
      const path = join(root, entry)
      const gitDir = join(path, '.git')
      if (path === HOME || path === MAIN || !existsSync(gitDir) || !statSync(gitDir).isDirectory()) continue
      const name = parseRemote(run('git', ['-C', path, 'remote', 'get-url', 'origin']) ?? '')
      if (name && !clones.some((clone) => clone.name.toLowerCase() === name.toLowerCase())) clones.push({ name, path })
    }
  }
  return clones
}

function repoState(path) {
  if (!existsSync(path)) return null
  const head = run('git', ['-C', path, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
  return {
    branch: run('git', ['-C', path, 'branch', '--show-current']) || 'detached',
    dirty: Boolean(run('git', ['-C', path, 'status', '--porcelain'])),
    defaultBranch: head ? head.replace(/^origin\//, '') : null,
  }
}

function daysAgo(days) {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
}

/** Repos the signed-in developer opened PRs in recently, or null when `gh` cannot answer. */
function recentPrs() {
  const out = run('gh', [
    'search', 'prs', '--author=@me', `--owner=${ORG}`, `--created=>=${daysAgo(LIVE_DAYS)}`,
    '--limit', '1000', '--json', 'repository',
  ])
  if (out === null) return null
  const counts = {}
  for (const pr of JSON.parse(out)) counts[pr.repository.name] = (counts[pr.repository.name] ?? 0) + 1
  return Object.entries(counts).map(([name, prs]) => ({ name, prs })).sort((a, b) => b.prs - a.prs)
}

/** Write the profile, and keep Claude Code's local settings pointing at its repos. */
function saveProfile(profile) {
  const settings = readJson(CLAUDE_LOCAL, {})
  const wired = []
  if (profile.agents.includes('claude')) {
    for (const name of profile.repos) {
      const path = repoPath(profile, name)
      if (!existsSync(path)) continue
      wired.push(slashes(path))
      if (profile.changes === 'worktree') {
        mkdirSync(`${path}.worktrees`, { recursive: true })
        wired.push(slashes(`${path}.worktrees`))
      }
    }
  }
  const before = settings.permissions?.additionalDirectories ?? []
  const after = mergeDirs(before, profile.wired ?? [], wired)
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    settings.permissions = { ...settings.permissions, additionalDirectories: after }
    writeJson(CLAUDE_LOCAL, settings)
  }
  writeJson(PROFILE, { ...profile, wired })
}

// ---------- commands ----------

function detect({ flags }) {
  const catalog = loadCatalog()
  const profile = loadProfile()
  const roots = list(flags, 'root').map((root) => resolve(root))
  if (!roots.length) roots.push(profile?.root ?? dirname(MAIN))
  const clones = scanClones(roots)
  const recent = recentPrs()
  const inCatalog = (name) => resolveNames([name], catalog).known[0]

  const suggested = []
  const suggest = (name, why) => {
    const known = inCatalog(name)
    if (!known) return
    const row = suggested.find((repo) => repo.name === known)
    if (row) row.why.push(why)
    else suggested.push({ name: known, about: catalog.find((repo) => repo.name === known).about, why: [why] })
  }
  for (const { name, prs } of recent ?? []) suggest(name, `${prs} PRs opened in the last ${LIVE_DAYS} days`)
  for (const { name, path } of clones) suggest(name, `cloned at ${path}`)

  console.log(JSON.stringify({
    login: run('gh', ['api', 'user', '--jq', '.login']),
    ghAnswered: recent !== null,
    roots,
    clones,
    recent: recent ?? [],
    suggested,
    uncatalogued: [...new Set([...clones, ...(recent ?? [])].map((repo) => repo.name).filter((name) => !inCatalog(name)))],
    profile,
  }, null, 2))
}

function init({ flags }) {
  const catalog = loadCatalog()
  const previous = loadProfile()
  const { known, unknown } = resolveNames(list(flags, 'repos'), catalog)
  if (unknown.length) fail(`Not in repos.json: ${unknown.join(', ')}. See \`${SELF} catalog\`, or add the repo to repos.json first.`)
  if (!known.length) fail('Name at least one repo: --repos core,forge')
  const changes = flags.changes?.at(-1) ?? previous?.changes ?? 'worktree'
  if (!CHANGES.includes(changes)) fail(`--changes is one of: ${CHANGES.join(', ')}`)
  const root = resolve(flags.root?.at(-1) ?? previous?.root ?? dirname(MAIN))

  // A clone whose folder is not named after its repo keeps its real path.
  const paths = {}
  for (const clone of scanClones([root])) {
    const name = resolveNames([clone.name], catalog).known[0]
    if (name && clone.path !== join(root, name)) paths[name] = clone.path
  }
  for (const pair of flags.path ?? []) {
    const [name, dir] = pair.split('=')
    const canonical = resolveNames([name], catalog).known[0]
    if (!canonical || !dir) fail(`--path takes <repo>=<directory>; got "${pair}"`)
    paths[canonical] = resolve(dir)
  }

  saveProfile({
    version: 1,
    login: run('gh', ['api', 'user', '--jq', '.login']),
    root,
    changes,
    agents: flags.agents ? list(flags, 'agents').map((agent) => agent.toLowerCase()) : (previous?.agents ?? []),
    repos: known,
    paths: Object.fromEntries(Object.entries(paths).filter(([name]) => known.includes(name))),
    wired: previous?.wired ?? [],
  })
  repos({ flags: {} })
}

function edit(names, change) {
  const profile = requireProfile()
  const { known, unknown } = resolveNames(names, loadCatalog())
  if (unknown.length) fail(`Not in repos.json: ${unknown.join(', ')}`)
  if (!known.length) fail('Name at least one repo.')
  profile.repos = change(profile.repos, known)
  saveProfile(profile)
  repos({ flags: {} })
}

function repos({ flags }) {
  const profile = requireProfile()
  const catalog = loadCatalog()
  const rows = profile.repos.map((name) => {
    const path = repoPath(profile, name)
    return { name, about: catalog.find((repo) => repo.name === name)?.about ?? '', path, state: repoState(path) }
  })
  if (flags.json) return console.log(JSON.stringify({ ...profile, repos: rows }, null, 2))

  console.log(`${profile.login ?? 'unknown login'} · clones in ${profile.root} · changes by ${profile.changes}\n`)
  for (const { name, about, path, state } of rows) {
    const status = state
      ? `on ${state.branch}${state.dirty ? ', uncommitted changes' : ', clean'}; default ${state.defaultBranch ?? 'unknown'}`
      : `not cloned: ${SELF} clone ${name}`
    console.log(`${name}\n  ${path}  (${status})\n  ${about || 'No description yet.'}`)
  }
  console.log(`\nTo change a repo, read its AGENTS.md or CLAUDE.md first. Then:`)
  for (const line of changeRecipe(profile.changes)) console.log(line)
  console.log(`\nEvery other live ${ORG} repo: ${SELF} catalog`)
}

function clone({ _: names }) {
  const profile = requireProfile()
  const wanted = names.length ? resolveNames(names, loadCatalog()).known : profile.repos
  const outside = wanted.filter((name) => !profile.repos.includes(name))
  if (outside.length) fail(`Not in your profile: ${outside.join(', ')}. Add first: ${SELF} add ${outside.join(' ')}`)
  const hasGh = run('gh', ['--version']) !== null
  for (const name of wanted) {
    const path = repoPath(profile, name)
    if (existsSync(path)) continue
    console.log(`Cloning ${ORG}/${name} into ${path}`)
    const [cmd, args] = hasGh
      ? ['gh', ['repo', 'clone', `${ORG}/${name}`, path]]
      : ['git', ['clone', `https://github.com/${ORG}/${name}.git`, path]]
    try {
      execFileSync(cmd, args, { stdio: 'inherit' })
    } catch {
      console.error(`Could not clone ${name}; check your access to ${ORG}/${name}.`)
    }
  }
  saveProfile(profile)
  repos({ flags: {} })
}

function catalogCommand({ flags }) {
  const catalog = loadCatalog()
  if (flags.json) return console.log(JSON.stringify(catalog, null, 2))
  const mine = loadProfile()?.repos ?? []
  for (const area of AREAS) {
    console.log(`${area}`)
    for (const repo of catalog.filter((entry) => entry.area === area)) {
      console.log(`  ${mine.includes(repo.name) ? '*' : ' '} ${repo.name}: ${repo.about || 'No description yet.'}`)
    }
  }
  console.log(`\n* in your profile. Clone any of them from github.com/${ORG}/<name>.`)
}

/** Which repo a term or repo name points at, what it uses, what uses it, and where its own map is. */
function mapCommand({ _: words, flags }) {
  const catalog = loadCatalog()
  const query = words.join(' ').trim()
  const mapped = (entry) => entry.map || entry.terms?.length || entry.uses?.length || usedBy(catalog, entry.name).length
  const found = query ? findInMap(catalog, query) : catalog.filter(mapped)
  if (flags.json) return console.log(JSON.stringify(found.map((entry) => ({ ...entry, usedBy: usedBy(catalog, entry.name) })), null, 2))
  if (!found.length) fail(`Nothing in repos.json matches "${query}". Try ${SELF} catalog.`)

  const profile = loadProfile()
  for (const entry of found) {
    console.log(`${entry.name} (${entry.area}): ${entry.about || 'No description yet.'}`)
    if (entry.map) {
      const local = profile?.repos.includes(entry.name) ? join(repoPath(profile, entry.name), entry.map) : null
      console.log(`  Its own map: ${local && existsSync(local) ? local : `${entry.map} in ${ORG}/${entry.name}`}`)
    }
    if (entry.terms?.length) console.log(`  Terms: ${entry.terms.join(', ')}`)
    for (const use of entry.uses ?? []) console.log(`  Uses ${use.repo}: ${use.how}`)
    for (const use of usedBy(catalog, entry.name)) console.log(`  Used by ${use.repo}: ${use.how}`)
  }
  if (found.some((entry) => usedBy(catalog, entry.name).length)) {
    console.log('\nBefore changing a repo, check that the repos using it still work.')
  }
}

/** Compare repos.json with the org on GitHub. Exits 1 when the catalogue needs a change. */
function check() {
  const catalog = loadCatalog()
  const org = []
  let cursor = null
  do {
    const out = run('gh', [
      'api', 'graphql', '-f', `since=${daysAgo(LIVE_DAYS)}T00:00:00Z`, '-f', `org=${ORG}`, ...(cursor ? ['-f', `after=${cursor}`] : []),
      '-f', `query=query($org: String!, $since: GitTimestamp!, $after: String) {
        organization(login: $org) { repositories(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { name isArchived defaultBranchRef { target { ... on Commit { history(since: $since) { totalCount } } } } }
        } } }`,
    ])
    if (out === null) fail(`gh could not list ${ORG}: ${run.lastError}`)
    const page = JSON.parse(out).data.organization.repositories
    org.push(...page.nodes)
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
  } while (cursor)

  const commits = (repo) => repo.defaultBranchRef?.target?.history?.totalCount ?? 0
  const names = catalog.map((repo) => repo.name)
  const self = parseRemote(run('git', ['-C', HOME, 'remote', 'get-url', 'origin']) ?? '')
  const missing = org.filter((repo) => !repo.isArchived && commits(repo) >= LIVE_COMMITS && !names.includes(repo.name) && repo.name !== self)
  const gone = catalog.filter((entry) => {
    const repo = org.find((candidate) => candidate.name === entry.name)
    return !repo || repo.isArchived
  })
  const badArea = catalog.filter((entry) => !AREAS.includes(entry.area))
  const undescribed = catalog.filter((entry) => !entry.about)
  const mapErrors = mapProblems(catalog)

  for (const repo of missing) console.log(`MISSING  ${repo.name}: ${commits(repo)} commits in ${LIVE_DAYS} days, not in repos.json`)
  for (const entry of gone) console.log(`GONE     ${entry.name}: archived or no longer in ${ORG}`)
  for (const entry of badArea) console.log(`AREA     ${entry.name}: "${entry.area}" is not one of ${AREAS.join(', ')}`)
  for (const entry of undescribed) console.log(`ABOUT    ${entry.name}: needs a description`)
  for (const problem of mapErrors) console.log(`MAP      ${problem}`)
  console.log(`${catalog.length} catalogued, ${org.filter((repo) => !repo.isArchived).length} unarchived in ${ORG}.`)
  if (missing.length || gone.length || badArea.length || mapErrors.length) process.exit(1)
}

const HELP = `${SELF} <command>

  repos              Your repos: path, state, and how to change one. --json for data.
  catalog            Every live ${ORG} repo by area. --json for data.
  map [term|repo]    Which repo a term means, what it uses and what uses it, and its own context map.
  detect             What this machine and GitHub say you work in, as JSON. --root <dir> to look elsewhere.
  init               Write your profile: --repos a,b [--root <dir>] [--changes worktree|branch]
                     [--agents claude,codex,cursor] [--path <repo>=<dir>]
  add <repo>...      Add repos to your profile.
  drop <repo>...     Remove repos from your profile.
  clone [repo]...    Clone your profile's repos that are missing.
  check              Compare repos.json with the org on GitHub.`

const COMMANDS = {
  repos,
  catalog: catalogCommand,
  map: mapCommand,
  detect,
  init,
  add: (args) => edit(args._, (current, names) => [...new Set([...current, ...names])]),
  drop: (args) => edit(args._, (current, names) => current.filter((name) => !names.includes(name))),
  clone,
  check,
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command = 'repos', ...rest] = process.argv.slice(2)
  if (!COMMANDS[command]) {
    console.log(HELP)
    process.exit(['help', '--help', '-h'].includes(command) ? 0 : 1)
  }
  COMMANDS[command](parseArgs(rest))
}
