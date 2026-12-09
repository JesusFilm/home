import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  changeRecipe, claudeSlack, codexSlack, cursorSlackName, findInMap, findPeople, formatPeople, list, loginKey, mainCheckout,
  mapProblems, mergeDirs, parseArgs, parseRemote, peopleProblems, replaces, repoPath, resolveNames, slackState, upsertPerson, usedBy,
  withCursorSlack, SLACK_MCP,
} from './home.mjs'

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
  { name: 'api', about: 'Arclight PHP API', status: 'legacy', replacedBy: { repo: 'core', how: 'apps/arclight serves it now.' } },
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

test('replaces lists the legacy repos a repo took over from, with how', () => {
  assert.deepEqual(replaces(mapCatalog, 'core'), [{ repo: 'api', how: 'apps/arclight serves it now.' }])
  assert.deepEqual(replaces(mapCatalog, 'forge'), [])
})

test('mapProblems catches bad statuses and replacedBy on live, unknown, self or unexplained successors', () => {
  assert.deepEqual(mapProblems([
    { name: 'a', status: 'archived' },
    { name: 'b', replacedBy: { repo: 'a', how: 'h' } },
    { name: 'c', status: 'legacy', replacedBy: { repo: 'gone', how: 'h' } },
    { name: 'd', status: 'legacy', replacedBy: { repo: 'd' } },
  ]), [
    'a: status is "legacy" or absent, not "archived"',
    'b: replacedBy is for legacy entries',
    'c: replaced by gone, which is not in repos.json',
    'd: replaced by itself',
    'd: replaced by d without saying how',
  ])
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

const people = [
  { name: 'Mike Allison', github: ['mikeallisonJS'], slack: { id: 'U01MIKE01', handle: 'mike' } },
  { name: 'Siyang Cao', github: ['csiyang', 'siyang-bot', 'siyang-app[bot]'], slack: { id: 'U02SIYANG' } },
  { name: 'Tanner Fleming', github: ['tanflem'] },
]
const names = (found) => found.map((person) => person.name)

test('loginKey treats case, @, app/ and [bot] as one login', () => {
  assert.equal(loginKey('@MikeAllisonJS'), 'mikeallisonjs')
  assert.equal(loginKey('app/siyang-app'), 'siyang-app')
  assert.equal(loginKey('siyang-app[bot]'), 'siyang-app')
})

test('findPeople finds a person by GitHub login, bot account, Slack id, mention, handle or name', () => {
  assert.deepEqual(names(findPeople(people, 'MIKEALLISONJS')), ['Mike Allison'])
  assert.deepEqual(names(findPeople(people, 'app/siyang-app')), ['Siyang Cao'])
  assert.deepEqual(names(findPeople(people, 'siyang-bot')), ['Siyang Cao'])
  assert.deepEqual(names(findPeople(people, 'U02SIYANG')), ['Siyang Cao'])
  assert.deepEqual(names(findPeople(people, '<@U01MIKE01>')), ['Mike Allison'])
  assert.deepEqual(names(findPeople(people, '@mike')), ['Mike Allison'])
  assert.deepEqual(names(findPeople(people, 'tanner fleming')), ['Tanner Fleming'])
  assert.deepEqual(names(findPeople(people, 'siyang')), ['Siyang Cao'])
  assert.deepEqual(names(findPeople(people, 'U09NOBODY')), [])
  assert.deepEqual(names(findPeople(people, 'nobody')), [])
})

test('peopleProblems catches missing fields, shared logins and ids, bad Slack ids and order', () => {
  assert.deepEqual(peopleProblems(people), [])
  assert.deepEqual(peopleProblems([
    { name: 'A', github: ['x'], slack: { id: 'U0AAAAAAA', handle: '@a' } },
    { name: 'B', github: ['X[bot]'], slack: { id: 'U0AAAAAAA' } },
    { name: 'C', github: [], slack: { id: 'mike' } },
    { github: ['y'] },
  ]), [
    'A: slack.handle is written without @',
    'B: GitHub login X[bot] also belongs to A',
    'B: Slack id U0AAAAAAA also belongs to A',
    'C: needs at least one GitHub login',
    'C: slack.id is a Slack member id (U…)',
    '{"github":["y"]}: needs a name',
  ])
  assert.deepEqual(peopleProblems([people[1], people[0]]), ['people.json is not sorted by name'])
})

test('upsertPerson adds a person in name order', () => {
  const next = upsertPerson(people, { name: 'Andries', github: ['ANDRI3S'], slack: { id: 'U03ANDRIES' } })
  assert.deepEqual(names(next), ['Andries', 'Mike Allison', 'Siyang Cao', 'Tanner Fleming'])
  assert.deepEqual(next[0], { name: 'Andries', github: ['ANDRI3S'], slack: { id: 'U03ANDRIES' } })
})

test('upsertPerson updates the entry sharing a login, keeping its other logins and fields', () => {
  const next = upsertPerson(people, { name: 'Tanner Fleming', github: ['TANFLEM', 'tanner-bot'], slack: { id: 'U04TANNER', handle: undefined } })
  assert.deepEqual(next[2], { name: 'Tanner Fleming', github: ['tanflem', 'tanner-bot'], slack: { id: 'U04TANNER' } })
  const same = upsertPerson(people, { name: 'Mike Allison', github: ['mikeallisonJS'], slack: { id: undefined, handle: undefined } })
  assert.deepEqual(same, people)
  assert.deepEqual(upsertPerson(people, { github: ['siyang-app[bot]'], slack: { handle: 'siyang' } })[1].slack, { id: 'U02SIYANG', handle: 'siyang' })
})

test('formatPeople writes one person per line that parses back', () => {
  const text = formatPeople(people)
  assert.equal(text.split('\n')[1], '  {"name": "Mike Allison", "github": ["mikeallisonJS"], "slack": {"id": "U01MIKE01", "handle": "mike"}},')
  assert.deepEqual(JSON.parse(text), people)
  assert.deepEqual(JSON.parse(formatPeople([{ name: 'Quote "Q", Comma: x', github: ['q'] }])), [{ name: 'Quote "Q", Comma: x', github: ['q'] }])
})

test('people.json has no problems and is written by formatPeople', () => {
  const text = readFileSync(new URL('../people.json', import.meta.url), 'utf8')
  assert.deepEqual(peopleProblems(JSON.parse(text)), [])
  assert.equal(text, formatPeople(JSON.parse(text)))
})

test('slackState reads Claude Code, Cursor and Codex status text', () => {
  assert.equal(slackState('✓ Connected'), 'connected')
  assert.equal(slackState('! Needs authentication'), 'login')
  assert.equal(slackState('✗ Failed to connect'), 'failed')
  assert.equal(slackState('⏸ Pending approval'), 'approval')
  assert.equal(slackState(' not loaded (needs approval)'), 'approval')
  assert.equal(slackState(' ready'), 'connected')
  assert.equal(slackState('not_logged_in'), 'login')
  assert.equal(slackState('o_auth'), 'connected')
})

test('claudeSlack finds a user server, the plugin or the claude.ai connector, connected first', () => {
  assert.equal(claudeSlack('No MCP servers configured. Use `claude mcp add` to add a server.'), null)
  assert.deepEqual(claudeSlack([
    'Checking MCP server health…',
    '',
    'github: https://api.githubcopilot.com/mcp/ (HTTP) - ✓ Connected',
    'slack: https://mcp.slack.com/mcp (HTTP) - ! Needs authentication',
  ].join('\n')), { name: 'slack', state: 'login' })
  assert.deepEqual(claudeSlack([
    'plugin:slack:slack: https://mcp.slack.com/mcp (HTTP) - ! Needs authentication',
    'claude.ai Slack: https://mcp.slack.com/mcp - ✓ Connected',
  ].join('\n')), { name: 'claude.ai Slack', state: 'connected' })
})

test('codexSlack finds a server on Slack\'s URL in codex mcp list --json', () => {
  const github = { name: 'github', transport: { url: 'https://api.githubcopilot.com/mcp/' }, auth_status: 'unsupported' }
  assert.equal(codexSlack([github]), null)
  assert.deepEqual(codexSlack([github, { name: 'work-slack', transport: { url: SLACK_MCP }, auth_status: 'not_logged_in' }]), { name: 'work-slack', state: 'login' })
})

test('withCursorSlack adds Slack beside other servers, once', () => {
  const config = { mcpServers: { github: { url: 'https://example.com/mcp' } } }
  const next = withCursorSlack(config, 'CID')
  assert.deepEqual(next.mcpServers, { github: config.mcpServers.github, slack: { url: SLACK_MCP, auth: { CLIENT_ID: 'CID' } } })
  assert.equal(cursorSlackName(next), 'slack')
  assert.equal(withCursorSlack(next), next)
  assert.equal(cursorSlackName(withCursorSlack({ mcpServers: { slack: { command: 'other-slack' } } }, 'CID')), 'slack-mcp')
  assert.equal(cursorSlackName(withCursorSlack({}, 'CID')), 'slack')
})
