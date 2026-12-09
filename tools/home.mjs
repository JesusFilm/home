#!/usr/bin/env node
// The home repo's helper: which JesusFilm repos this developer works in, where
// they are on this machine, and what state they are in. Zero dependencies; Node 22+.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ORG = 'JesusFilm'
export const AREAS = ['platform', 'product', 'site', 'media', 'agents', 'engineering']
export const CHANGES = ['worktree', 'branch']
// An entry with no `status` is live. A legacy one is no longer developed and is kept for reference.
export const STATUSES = ['legacy']
// `check` calls an org repo live when its default branch has at least this many commits in LIVE_DAYS.
const LIVE_COMMITS = 5
const LIVE_DAYS = 90

export const SLACK_MCP = 'https://mcp.slack.com/mcp'
// The JFP Slack workspace: the one to pick when Slack's sign-in page asks.
export const SLACK_WORKSPACE = 'jfp-digital.slack.com'
// Slack's MCP server has no dynamic client registration: an agent signs in through a Slack app Slack publishes for it.
// Claude Code: docs.slack.dev/ai/slack-mcp-server/connect-to-claude. Cursor: .cursor-mcp.json in slackapi/slack-skills-plugin.
// Slack publishes none for Codex (its plugin ships skills only there), so `slack` reports Codex and connects nothing.
const SLACK_CLIENTS = {
  claude: { id: '1601185624273.8899143856786', port: '3118' },
  cursor: { id: '3660753192626.8903469228982' },
}

const HOME = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// One developer's files live in the main checkout, so every worktree of this repo shares them.
const MAIN = mainCheckout(run('git', ['-C', HOME, 'rev-parse', '--path-format=absolute', '--git-common-dir']), HOME)
const PROFILE = join(MAIN, '.home', 'me.json')
const CLAUDE_LOCAL = join(MAIN, '.claude', 'settings.local.json')
const PEOPLE = join(HOME, 'people.json')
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
 * `terms` (org words that mean this repo), `uses` ({ repo, how }: repos a change can break this one from),
 * `status` (absent for live, "legacy" for a repo kept for reference) and `replacedBy` ({ repo, how }: the repo
 * doing a legacy repo's job now).
 */
export function mapProblems(catalog) {
  const problems = []
  const owner = {}
  for (const entry of catalog) {
    if (entry.status !== undefined && !STATUSES.includes(entry.status)) {
      problems.push(`${entry.name}: status is "legacy" or absent, not "${entry.status}"`)
    }
    if (entry.replacedBy) {
      const { repo, how } = entry.replacedBy
      if (entry.status !== 'legacy') problems.push(`${entry.name}: replacedBy is for legacy entries`)
      if (!catalog.some((other) => other.name === repo)) problems.push(`${entry.name}: replaced by ${repo}, which is not in repos.json`)
      if (repo === entry.name) problems.push(`${entry.name}: replaced by itself`)
      if (!how) problems.push(`${entry.name}: replaced by ${repo} without saying how`)
    }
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

/** The legacy repos whose job `name` does now, each with how. */
export function replaces(catalog, name) {
  return catalog.filter((entry) => entry.replacedBy?.repo === name).map((entry) => ({ repo: entry.name, how: entry.replacedBy.how }))
}

export const isLegacy = (entry) => entry.status === 'legacy'

// ---------- people (people.json: { name, github: [logins], slack?: { id, handle? } }, sorted by name) ----------

/** A GitHub login as one key: any case, `app/x` and `x[bot]` both mean the app x. */
export function loginKey(login) {
  return String(login).trim().replace(/^@/, '').replace(/^app\//i, '').replace(/\[bot\]$/i, '').toLowerCase()
}

const SLACK_ID = /^<?@?([UW][A-Z0-9]{6,})(?:\|[^>]*)?>?$/

export function sortPeople(people) {
  return [...people].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
}

/**
 * The people a query names. A Slack id (`U…`, or a `<@U…>` mention) matches that id; otherwise a GitHub login or
 * Slack handle (with or without `@`) matches exactly, then a name exactly, then any name, login or handle containing it.
 */
export function findPeople(people, query) {
  const raw = String(query).trim()
  const id = SLACK_ID.exec(raw)?.[1]
  if (id) return people.filter((person) => person.slack?.id === id)
  const key = loginKey(raw)
  const handle = raw.replace(/^@/, '').toLowerCase()
  const byAccount = people.filter((person) =>
    person.github.some((login) => loginKey(login) === key) || person.slack?.handle?.toLowerCase() === handle)
  if (byAccount.length) return byAccount
  const q = raw.toLowerCase()
  const byName = people.filter((person) => person.name.toLowerCase() === q)
  if (byName.length) return byName
  return people.filter((person) => [person.name, person.slack?.handle, ...person.github].some((text) => text?.toLowerCase().includes(handle)))
}

/** What is wrong with people.json: missing fields, a login or Slack id on two people, a bad Slack id, wrong order. */
export function peopleProblems(people) {
  const problems = []
  const logins = {}, ids = {}
  for (const person of people) {
    const who = person.name || JSON.stringify(person)
    if (!person.name) problems.push(`${who}: needs a name`)
    if (!Array.isArray(person.github) || !person.github.length) problems.push(`${who}: needs at least one GitHub login`)
    for (const login of person.github ?? []) {
      const key = loginKey(login)
      if (logins[key] && logins[key] !== who) problems.push(`${who}: GitHub login ${login} also belongs to ${logins[key]}`)
      logins[key] ??= who
    }
    if (person.slack !== undefined) {
      if (!/^[UW][A-Z0-9]{6,}$/.test(person.slack?.id ?? '')) problems.push(`${who}: slack.id is a Slack member id (U…)`)
      else if (ids[person.slack.id]) problems.push(`${who}: Slack id ${person.slack.id} also belongs to ${ids[person.slack.id]}`)
      else ids[person.slack.id] = who
      if (person.slack?.handle?.startsWith('@')) problems.push(`${who}: slack.handle is written without @`)
    }
  }
  if (!problems.length && JSON.stringify(sortPeople(people)) !== JSON.stringify(people)) problems.push('people.json is not sorted by name')
  return problems
}

/**
 * people.json with one person added or brought up to date. The entry is the one sharing a GitHub login or the Slack
 * id; it keeps its other logins and fields. Blank values in `person` change nothing.
 */
export function upsertPerson(people, person) {
  const keys = (person.github ?? []).map(loginKey)
  const index = people.findIndex((entry) =>
    entry.github.some((login) => keys.includes(loginKey(login))) || (person.slack?.id && entry.slack?.id === person.slack.id))
  const existing = index === -1 ? { github: [] } : people[index]
  const github = [...existing.github]
  for (const login of person.github ?? []) if (!github.some((known) => loginKey(known) === loginKey(login))) github.push(login)
  const given = Object.fromEntries(Object.entries(person.slack ?? {}).filter(([, value]) => value))
  const slack = { ...existing.slack, ...given }
  const next = { name: person.name || existing.name, github, ...(Object.keys(slack).length ? { slack } : {}) }
  return sortPeople(index === -1 ? [...people, next] : people.with(index, next))
}

/** people.json text: one person per line, so a pull request changes one line per person. */
export function formatPeople(people) {
  const line = (person) => JSON.stringify(person).replace(/("(?:[^"\\]|\\.)*")|([:,])/g, (_, text, punct) => text ?? `${punct} `)
  return `[\n${people.map((person) => `  ${line(person)}`).join(',\n')}\n]\n`
}

export function describePerson(person) {
  const slack = person.slack ? `<@${person.slack.id}>${person.slack.handle ? ` (@${person.slack.handle})` : ''}` : 'not recorded yet'
  return `${person.name}\n  GitHub: ${person.github.join(', ')}\n  Slack: ${slack}`
}

// ---------- Slack in each agent ----------

const SLACK_STATES = {
  connected: 'connected', login: 'needs sign-in', approval: 'needs approval', failed: 'failed to connect', unknown: 'added, sign-in not checked',
}

/** connected, login (needs sign-in), approval or failed, from one agent's status text for a server. */
export function slackState(status) {
  if (/✓|connected|ready|logged.?in$|o_?auth$|bearer/i.test(status) && !/not.?logged|fail|error/i.test(status)) return 'connected'
  if (/auth|log(ged)?.?in|sign.?in/i.test(status)) return 'login'
  if (/approv|pending/i.test(status)) return 'approval'
  return 'failed'
}

/** The Slack server in `claude mcp list` output, connected ones first: a user server, the plugin or the claude.ai connector. */
export function claudeSlack(listOutput) {
  const found = []
  for (const line of String(listOutput ?? '').split('\n')) {
    const match = /^(.+?): (\S+).* - (.+)$/.exec(line.trim())
    if (match && (match[2].includes('mcp.slack.com') || /slack/i.test(match[1]))) found.push({ name: match[1], state: slackState(match[3]) })
  }
  return found.find((server) => server.state === 'connected') ?? found[0] ?? null
}

/** The Slack server in `codex mcp list --json` output. */
export function codexSlack(servers) {
  const server = (servers ?? []).find((entry) => entry.transport?.url?.includes('mcp.slack.com'))
  return server ? { name: server.name, state: slackState(server.auth_status ?? '') } : null
}

/** The name of the Slack server in a Cursor mcp.json, or null. */
export function cursorSlackName(config) {
  return Object.entries(config?.mcpServers ?? {}).find(([, server]) => server?.url?.includes('mcp.slack.com'))?.[0] ?? null
}

/** A Cursor mcp.json with Slack's server added beside the servers already in it. */
export function withCursorSlack(config, clientId = SLACK_CLIENTS.cursor.id) {
  if (cursorSlackName(config)) return config
  const name = config?.mcpServers?.slack ? 'slack-mcp' : 'slack'
  return { ...config, mcpServers: { ...config?.mcpServers, [name]: { url: SLACK_MCP, auth: { CLIENT_ID: clientId } } } }
}

// ---------- the machine ----------

function run(cmd, args, cwd, timeout) {
  try {
    return execFileSync(cmd, args, { cwd, timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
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
const loadPeople = () => readJson(PEOPLE, [])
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
  const self = parseRemote(run('git', ['-C', HOME, 'remote', 'get-url', 'origin']) ?? '')

  const suggested = []
  const suggest = (name, why) => {
    const known = inCatalog(name)
    if (!known) return
    const row = suggested.find((repo) => repo.name === known)
    if (row) row.why.push(why)
    else {
      const entry = catalog.find((repo) => repo.name === known)
      suggested.push({ name: known, about: entry.about, ...(isLegacy(entry) && { legacy: true }), why: [why] })
    }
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
    uncatalogued: [...new Set([...clones, ...(recent ?? [])].map((repo) => repo.name).filter((name) => !inCatalog(name) && name !== self))],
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
  const legacy = flags.legacy !== undefined
  const shown = catalog.filter((entry) => isLegacy(entry) === legacy)
  if (flags.json) return console.log(JSON.stringify(shown, null, 2))
  const mine = loadProfile()?.repos ?? []
  if (legacy) console.log(`Legacy ${ORG} repos: no longer developed, kept as reference. Read them; build in the repo that replaced them.\n`)
  for (const area of AREAS) {
    const rows = shown.filter((entry) => entry.area === area)
    if (!rows.length) continue
    console.log(`${area}`)
    for (const repo of rows) {
      const successor = repo.replacedBy ? ` Replaced by ${repo.replacedBy.repo}.` : ''
      console.log(`  ${mine.includes(repo.name) ? '*' : ' '} ${repo.name}: ${repo.about || 'No description yet.'}${successor}`)
    }
  }
  console.log(`\n* in your profile. Clone any of them from github.com/${ORG}/<name>.`)
  const others = catalog.length - shown.length
  if (others) console.log(legacy ? `${others} live repos: ${SELF} catalog` : `${others} legacy repos, kept as reference: ${SELF} catalog --legacy`)
}

/** Which repo a term or repo name points at, what it uses, what uses it, and where its own map is. */
function mapCommand({ _: words, flags }) {
  const catalog = loadCatalog()
  const query = words.join(' ').trim()
  const mapped = (entry) => entry.map || entry.terms?.length || entry.uses?.length || entry.replacedBy ||
    usedBy(catalog, entry.name).length || replaces(catalog, entry.name).length
  const found = query ? findInMap(catalog, query) : catalog.filter(mapped)
  if (flags.json) {
    const rows = found.map((entry) => ({ ...entry, usedBy: usedBy(catalog, entry.name), replaces: replaces(catalog, entry.name) }))
    return console.log(JSON.stringify(rows, null, 2))
  }
  if (!found.length) fail(`Nothing in repos.json matches "${query}". Try ${SELF} catalog.`)

  const profile = loadProfile()
  for (const entry of found) {
    console.log(`${entry.name} (${entry.area}${isLegacy(entry) ? ', legacy: read for reference' : ''}): ${entry.about || 'No description yet.'}`)
    if (entry.replacedBy) console.log(`  Replaced by ${entry.replacedBy.repo}: ${entry.replacedBy.how}`)
    if (entry.map) {
      const local = profile?.repos.includes(entry.name) ? join(repoPath(profile, entry.name), entry.map) : null
      console.log(`  Its own map: ${local && existsSync(local) ? local : `${entry.map} in ${ORG}/${entry.name}`}`)
    }
    if (entry.terms?.length) console.log(`  Terms: ${entry.terms.join(', ')}`)
    for (const use of entry.uses ?? []) console.log(`  Uses ${use.repo}: ${use.how}`)
    // Legacy callers cannot break, so they get one line: `map <name>` says how each used it.
    const users = usedBy(catalog, entry.name)
    const legacyNames = new Set(catalog.filter(isLegacy).map((other) => other.name))
    for (const use of users.filter((use) => !legacyNames.has(use.repo))) console.log(`  Used by ${use.repo}: ${use.how}`)
    const oldUsers = users.filter((use) => legacyNames.has(use.repo)).map((use) => use.repo)
    if (oldUsers.length) console.log(`  Used by legacy repos: ${oldUsers.join(', ')}`)
    for (const old of replaces(catalog, entry.name)) console.log(`  Replaces ${old.repo} (legacy): ${old.how}`)
  }
  if (found.some((entry) => !isLegacy(entry) && usedBy(catalog, entry.name).some((use) => !isLegacy(catalog.find((other) => other.name === use.repo))))) {
    console.log('\nBefore changing a repo, check that the repos using it still work.')
  }
}

/** Who a GitHub login, Slack id, handle or name is, on both sides. */
function who({ _: words, flags }) {
  const people = loadPeople()
  const query = words.join(' ').trim()
  const found = query ? findPeople(people, query) : people
  if (flags.json) return console.log(JSON.stringify(found, null, 2))
  if (!found.length) {
    fail(`No one in people.json matches "${query}". Find them in Slack (slack_search_users) or on GitHub, confirm with the developer, and add them by pull request.`)
  }
  console.log(found.map(describePerson).join('\n'))
}

/** Add or update the developer's own people.json entry on a branch from origin/main, and open the pull request. */
function me({ flags }) {
  const user = run('gh', ['api', 'user'])
  if (user === null) fail('gh is not signed in here: run `gh auth login`, then this again.')
  const { login, name: ghName } = JSON.parse(user)
  const id = flags.slack?.at(-1)
  if (id !== undefined && !/^[UW][A-Z0-9]{6,}$/.test(id)) {
    fail('--slack takes your Slack member id, U followed by capitals and digits. In Slack: your profile, ⋮, Copy member ID.')
  }
  const handle = flags.handle?.at(-1)?.replace(/^@/, '')

  if (run('git', ['-C', MAIN, 'fetch', 'origin', 'main']) === null) fail(`Could not fetch origin main: ${run.lastError}`)
  const base = JSON.parse(run('git', ['-C', MAIN, 'show', 'origin/main:people.json']) ?? '[]')
  const existing = base.find((person) => person.github.some((known) => loginKey(known) === loginKey(login)))
  const name = flags.name?.at(-1) ?? existing?.name ?? ghName
  if (!name) fail('GitHub has no name for you: pass --name "Your Name".')
  const next = upsertPerson(base, { name, github: [login, ...list(flags, 'github')], slack: { id, handle } })
  const problems = peopleProblems(next)
  if (problems.length) fail(problems.join('\n'))

  console.log(describePerson(findPeople(next, login)[0]))
  if (JSON.stringify(next) === JSON.stringify(base)) return console.log('\nYour entry in people.json is already current.')
  if (flags['dry-run']) return console.log('\nThat changes people.json. Run again without --dry-run to open the pull request.')

  // One branch per developer, reused once its earlier pull request is merged or closed.
  const branch = `people/${login}`
  const dir = `${MAIN}.worktrees/people-${login}`
  const repo = `${ORG}/${parseRemote(run('git', ['-C', MAIN, 'remote', 'get-url', 'origin']) ?? '') ?? 'home'}`
  if (existsSync(dir)) fail(`${dir} already exists. Finish that change, or remove it: git -C ${MAIN} worktree remove ${dir}`)
  const open = run('gh', ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url'])
  if (open) fail(`\nYour pull request ${open} is still open. Once it is merged or closed, run this again.`)
  if (run('git', ['-C', MAIN, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]) !== null) run('git', ['-C', MAIN, 'branch', '-D', branch])
  if (run('git', ['-C', MAIN, 'worktree', 'add', dir, '-b', branch, 'origin/main']) === null) fail(`Could not start ${branch}: ${run.lastError}`)
  writeFileSync(join(dir, 'people.json'), formatPeople(next))
  const title = `people.json: ${existing ? 'update' : 'add'} ${name}`
  if (run('git', ['-C', dir, 'commit', '-m', title, '--', 'people.json']) === null) fail(`Could not commit in ${dir}: ${run.lastError}`)

  const body = `${existing ? 'Updates' : 'Adds'} ${name}'s entry, so agents can match their GitHub and Slack accounts. Written by \`${SELF} me\`.`
  const prCommand = `gh pr create --repo ${repo} --base main --head ${branch} --title "${title}" --body "${body.replaceAll('`', '')}"`
  if (run('git', ['-C', dir, 'push', '--force', '-u', 'origin', branch]) === null) {
    fail(`\nCommitted on ${branch} in ${dir}, but the push failed: ${run.lastError}\nOnce you can push to ${repo}:\n  git -C ${dir} push --force -u origin ${branch}\n  ${prCommand}`)
  }
  const url = run('gh', ['pr', 'create', '--repo', repo, '--base', 'main', '--head', branch, '--title', title, '--body', body])
  if (url === null) fail(`\nPushed ${branch}, but gh could not open the pull request: ${run.lastError}\nOpen it with:\n  ${prCommand}`)
  run('git', ['-C', MAIN, 'worktree', 'remove', dir])
  console.log(`\nOpened ${url}\npeople.json changes once it is merged.`)
}

/** Whether one agent reaches Slack's MCP server, and with `connect`, add the server where it is missing. */
function slackAgent(agent, connect) {
  const row = (state, server, next, added = false) => ({ agent, state, server, added, next })

  if (agent === 'claude') {
    if (run('claude', ['--version']) === null) return row(null, null, 'Claude Code is not on PATH here.')
    let found = claudeSlack(run('claude', ['mcp', 'list'], MAIN, 120_000))
    let added = false
    if (!found && connect) {
      const { id, port } = SLACK_CLIENTS.claude
      const out = run('claude', ['mcp', 'add', '--scope', 'user', '--transport', 'http', '--client-id', id, '--callback-port', port, 'slack', SLACK_MCP])
      if (out === null) return row(null, null, `claude mcp add failed: ${run.lastError}`)
      found = { name: 'slack', state: 'login' }
      added = true
    }
    if (!found) return row(null, null, `Connect: ${SELF} slack --connect`)
    const next = {
      connected: null,
      login: `Sign in, in a terminal: claude mcp login "${found.name}" (it opens the browser; add --no-browser over SSH), or /mcp in Claude Code. Pick ${SLACK_WORKSPACE}. Sessions started before this see Slack after a restart.`,
      approval: 'Approve it: /mcp in Claude Code.',
      failed: `Check it: claude mcp get "${found.name}". A ${SLACK_WORKSPACE} admin may still have to approve the Claude app for MCP.`,
    }[found.state]
    return row(found.state, found.name, next, added)
  }

  if (agent === 'cursor') {
    const path = join(homedir(), '.cursor', 'mcp.json')
    let config = readJson(path, {})
    let name = cursorSlackName(config)
    let added = false
    if (!name && connect) {
      config = withCursorSlack(config)
      writeJson(path, config)
      name = cursorSlackName(config)
      added = true
    }
    if (!name) return row(null, null, `Connect: ${SELF} slack --connect`)
    const cli = ['cursor-agent', 'agent'].find((cmd) => run(cmd, ['--version']) !== null)
    const line = cli && run(cli, ['mcp', 'list'], MAIN, 60_000)?.split('\n').find((text) => text.startsWith(`${name}:`))
    const state = line ? slackState(line.slice(name.length + 1)) : 'unknown'
    const signIn = `Sign in: ${cli ?? 'cursor-agent'} mcp login ${name}, or in Cursor: Settings, MCP, ${name}, Connect. Pick ${SLACK_WORKSPACE}, and approve the server when Cursor asks.`
    return row(state, name, state === 'connected' ? null : signIn, added)
  }

  if (agent === 'codex') {
    let found = null
    try {
      found = codexSlack(JSON.parse(run('codex', ['mcp', 'list', '--json'], MAIN, 60_000) ?? '[]'))
    } catch {}
    if (found) return row(found.state, found.name, found.state === 'connected' ? null : `Sign in: codex mcp login ${found.name}`)
    return row(null, null, 'Slack has no sign-in for Codex yet (its MCP server only takes clients Slack registered). Use Claude Code or Cursor for Slack work.')
  }

  return row(null, null, `${SELF} does not connect ${agent}. Slack's server is ${SLACK_MCP}; it only takes clients Slack registered.`)
}

/** Whether each of the developer's agents reaches Slack. --connect adds Slack's server to the agents' user config. */
function slackCommand({ flags }) {
  const agents = flags.agents ? list(flags, 'agents').map((agent) => agent.toLowerCase()) : requireProfile().agents
  if (!agents.length) fail(`No agents in your profile. Name them: ${SELF} slack --agents claude,cursor`)
  const rows = agents.map((agent) => slackAgent(agent, Boolean(flags.connect)))
  if (flags.json) return console.log(JSON.stringify(rows, null, 2))
  for (const { agent, state, server, added, next } of rows) {
    const status = state ? `${SLACK_STATES[state]} (server "${server}"${added ? ', just added' : ''})` : 'not connected'
    console.log(`${agent}: ${status}${next ? `\n  ${next}` : ''}`)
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
  const find = (entry) => org.find((candidate) => candidate.name === entry.name)
  // A legacy entry may be archived; it is gone only when the org no longer has it.
  const gone = catalog.filter((entry) => !find(entry) || (find(entry).isArchived && !isLegacy(entry)))
  const revived = catalog.filter((entry) => isLegacy(entry) && find(entry) && !find(entry).isArchived && commits(find(entry)) >= LIVE_COMMITS)
  const badArea = catalog.filter((entry) => !AREAS.includes(entry.area))
  const undescribed = catalog.filter((entry) => !entry.about)
  const mapErrors = mapProblems(catalog)
  const peopleErrors = peopleProblems(loadPeople())

  for (const repo of missing) console.log(`MISSING  ${repo.name}: ${commits(repo)} commits in ${LIVE_DAYS} days, not in repos.json`)
  for (const entry of gone) console.log(`GONE     ${entry.name}: ${find(entry) ? 'archived: mark it legacy or remove it' : `no longer in ${ORG}`}`)
  for (const entry of revived) console.log(`REVIVED  ${entry.name}: legacy, but ${commits(find(entry))} commits in ${LIVE_DAYS} days`)
  for (const entry of badArea) console.log(`AREA     ${entry.name}: "${entry.area}" is not one of ${AREAS.join(', ')}`)
  for (const entry of undescribed) console.log(`ABOUT    ${entry.name}: needs a description`)
  for (const problem of mapErrors) console.log(`MAP      ${problem}`)
  for (const problem of peopleErrors) console.log(`PEOPLE   ${problem}`)
  const legacyCount = catalog.filter(isLegacy).length
  console.log(`${catalog.length - legacyCount} live and ${legacyCount} legacy catalogued, ${org.length} in ${ORG} (${org.filter((repo) => repo.isArchived).length} archived).`)
  if (missing.length || gone.length || revived.length || badArea.length || mapErrors.length || peopleErrors.length) process.exit(1)
}

const HELP = `${SELF} <command>

  repos              Your repos: path, state, and how to change one. --json for data.
  catalog            Every live ${ORG} repo by area. --legacy for the old ones kept as reference; --json for data,
                     with the same selection.
  map [term|repo]    Which repo a term means, what it uses and what uses it, what it replaced or what replaced it,
                     and its own context map.
  detect             What this machine and GitHub say you work in, as JSON. --root <dir> to look elsewhere.
  init               Write your profile: --repos a,b [--root <dir>] [--changes worktree|branch]
                     [--agents claude,codex,cursor] [--path <repo>=<dir>]
  add <repo>...      Add repos to your profile.
  drop <repo>...     Remove repos from your profile.
  clone [repo]...    Clone your profile's repos that are missing.
  who [query]        A developer's GitHub logins and Slack id, by login, Slack id, @handle or name. --json for data.
  me                 Add or update your own people.json entry and open its pull request:
                     [--slack <U…>] [--handle <slack-handle>] [--name "Name"] [--github <other-login>] [--dry-run]
  slack              Whether each of your agents reaches Slack. --connect adds Slack where it is missing.
                     [--agents claude,cursor] [--json]
  check              Compare repos.json with the org on GitHub, and check people.json.`

const COMMANDS = {
  repos,
  catalog: catalogCommand,
  map: mapCommand,
  who,
  me,
  slack: slackCommand,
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
