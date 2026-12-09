# home

The home repo for JesusFilm engineering. It answers two questions for a developer or a coding agent: which repos
exist, and which of them you work in on this machine. Shared agent instructions, skills and docs live here too, so
they are written once.

## Set up

1. Clone this repo beside your other JesusFilm clones:

   ```sh
   gh repo clone JesusFilm/home
   ```

2. Start your coding agent in it and ask to be set up (in Claude Code: `/setup-jfp-home`). The agent looks at the clones
   on your machine and the pull requests you opened in the last 90 days, then asks four questions:

   - which repos you work in;
   - which folder holds your clones;
   - whether an agent should change a repo in a new git worktree or on a branch in the clone;
   - which coding agents you use.

   Then it offers to connect your agents to the JFP Slack, `jfp-digital.slack.com` (Claude Code and Cursor; you sign
   in with your own Slack account) and opens a pull request adding you to `people.json`, which maps GitHub logins to
   Slack members.

   An agent without skill support can follow `.agents/skills/setup-jfp-home/SKILL.md` directly.

Your answers go in `.home/me.json`, which is gitignored: nothing about your machine is committed. With Claude Code
among your agents, setup also lists your repos in `.claude/settings.local.json`, so an agent started here can work in
them without asking per file.

## Use

```sh
node tools/home.mjs repos        # your repos: path, branch state, how to change one
node tools/home.mjs catalog      # every live JesusFilm repo, by area; --legacy for older ones kept as reference
node tools/home.mjs map MMDB     # which repo a term means, what it uses, what replaced it
node tools/home.mjs add lantern  # add a repo to your profile; `drop` removes one
node tools/home.mjs clone        # clone the repos in your profile that are missing
node tools/home.mjs who tanflem  # someone's GitHub logins and Slack id, by login, Slack id, @handle or name
node tools/home.mjs slack        # whether your agents reach Slack; --connect adds it
```

Start an agent here for work that spans repos. For work inside one repo, start it in that repo.

## What lives where

| Here, shared, changed by pull request | In each repo | On your machine only |
|---|---|---|
| `repos.json`, the catalogue | Its own `AGENTS.md`, build and test commands | `.home/me.json`, your profile |
| `people.json`, GitHub logins to Slack members | Its code, issues and pull requests | `.claude/settings.local.json` |
| `AGENTS.md`, the rules for cross-repo work | | Your agents' Slack sign-in, in each agent's own config |
| Skills every repo would otherwise copy | Skills only that repo needs | |

## Keeping the catalogue current

`repos.json` lists the repos with real activity: at least 5 commits on the default branch in the last 90 days when it
was written. It also lists legacy repos, marked `"status": "legacy"`: older code that is no longer developed but is
worth reading, such as the PHP Arclight API, the old jesusfilm.org sites and the first mobile apps. Each says when
it was active and, when a successor is known, names it in `replacedBy`. Empty repos are left out.

`node tools/home.mjs check` compares it with the org on GitHub and reports live repos that are missing, live entries
that were archived, legacy entries that became active again, and entries with no description. It exits 1 when the
catalogue needs a change, so it can run as a scheduled check.

## Development

Tools are plain Node 22+ with no dependencies. `node --test tools/` runs the tests.
