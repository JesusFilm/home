# home

The JesusFilm home repo: the catalogue of the org's repos, live and legacy, and the agent instructions, skills and docs they
share. Start here for work that spans repos, or to find which repo something lives in.

## Repos

- `node tools/home.mjs repos` prints this developer's repos: local path, branch state, and the command for changing
  one. Run it before reading or changing any other repo. "No profile" means: run the `setup-jfp-home` skill.
- `node tools/home.mjs catalog` lists every live JesusFilm repo by area, from `repos.json`; `catalog --legacy` lists
  the older ones kept for reference. A repo outside the developer's profile is cloned from
  `github.com/JesusFilm/<name>` when the task needs it.
- `node tools/home.mjs map <term|repo>` says which repo a term means (NextSteps, Watch, Wheat, MMDB...), what that
  repo uses, what uses it, what it replaced or what replaced it, and where its own context map is. Read that map for
  anything inside the repo. Before changing a repo, run `map` on it and check that the repos using it still work.
- A legacy repo is reference: read it to learn how something used to work (an old API's behaviour, a data model, a
  past site), and make the change in the repo that replaced it. Change a legacy repo only when the developer asks.

## People and Slack

- `people.json` maps each developer's GitHub logins (bot and agent accounts whose pull requests count as theirs) to
  their Slack member id. `node tools/home.mjs who <github-login|U...|@handle|name>` looks someone up on both sides.
  Use it to turn a pull request, issue or commit author into a Slack mention (`<@U...>`), to find the pull requests
  of someone named in Slack (`gh search prs --author <login>` for each login), and to say whose a bot's pull request
  is. Someone missing: find them (`slack_search_users`, `gh api users/<login>`), confirm with the developer, and add
  them by pull request; setup adds each developer's own entry.
- Setup connects each developer's agents to the JFP Slack workspace, `jfp-digital.slack.com`
  (`node tools/home.mjs slack` says whether this machine's agents reach it). With the Slack tools, search Slack for
  context the code does not hold (why a change was made, what a thread decided, who owns something) before asking the
  developer. Post, react or send only when the developer asks.

## Changing another repo

1. Read that repo's `AGENTS.md` or `CLAUDE.md` first. Its rules beat anything written here.
2. Make the change the way `repos` prints: a worktree or a branch, as the developer chose. The clone's default
   branch stays clean.
3. Run that repo's own lint, type-check and tests before pushing. One pull request per repo, under that repo's rules.

A task inside a single repo runs better from an agent started in that repo: say so before starting it from here.

## This repo

- `repos.json` is shared: one entry per repo (`name`, `area`, `about`), changed by pull request. A repo no longer
  developed but worth reading has `"status": "legacy"`, an `about` that says when it was active, and, when another
  repo does its job now, `replacedBy` (`{ repo, how }`). Empty repos stay out.
  Optional map fields: `map` (the repo's own context map, a path inside it), `terms` (org words that mean this
  repo, each owned by one repo) and `uses` (`{ repo, how }`: repos whose changes can break this one). Record only
  links you found in the code; each repo's own map stays the source for what is inside it.
  `node tools/home.mjs check` compares it with the org on GitHub, and checks `people.json`.
- `people.json` is shared too: `{ name, github: [logins], slack?: { id, handle? } }`, one person per line, sorted by
  name, changed by pull request (`home.mjs me` writes the developer's own). Record a GitHub login or Slack id only when
  you are sure whose it is.
- `.home/` and `.claude/settings.local.json` belong to one developer on one machine and are gitignored. Machine
  paths, tokens and thread links stay out of every committed file.
  `home.mjs` keeps them in the main checkout, so every worktree of this repo shares one profile.
- Tools are Node 22+ with no dependencies, so they run on every developer's machine. `node --test tools/` runs
  their tests.
- Skills live in `.agents/skills/`; `.claude/skills/` holds a symlink to each.
