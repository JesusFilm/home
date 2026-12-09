---
name: setup-jfp-home
description: "Set up or change this developer's home-repo profile: which JesusFilm repos they work in, where their clones live, how agents change a repo, their agents' Slack connection and their people.json entry. Use when `tools/home.mjs` reports no profile, the developer wants to add, drop or re-pick their repos, or wants to connect Slack or add themselves to people.json."
---

# Set up the home repo

The **profile** (`.home/me.json`, gitignored) records how one developer uses this repo on one machine: their repos,
the folder their clones live in, how an agent changes a repo, and which coding agents they run. `tools/home.mjs` owns
the file and keeps it in the main checkout, which every worktree of this repo shares; write it only through the
commands below.

A developer who only wants to add or drop repos: `node tools/home.mjs add <repo>...` or `drop <repo>...`, then steps 5
and 8. One who only wants Slack connected, or their people.json entry added or changed: steps 6 and 7. Everything else
(first run, a new machine, a moved clone folder) takes every step.

## Steps

1. **Detect.** Run `node tools/home.mjs detect`. The JSON holds `suggested` (catalogued repos, each with its reasons:
   pull requests the developer opened in the last 90 days, clones found on disk), `roots` (the folders searched),
   `clones`, `uncatalogued`, and the current `profile` if there is one. `ghAnswered: false` means GitHub could not be
   asked: tell the developer the suggestions come from disk alone.

2. **Interview.** Ask all four questions in one round, with the harness's question tool when it has one. Offer a
   default for each: the existing `profile` value, else the detected one.
   - **Repos**: which repos do you work in? List `suggested` with each repo's reasons; mark a `legacy: true` one as
     legacy (kept for reference, no longer developed). Add the output of `node tools/home.mjs catalog` when the
     developer wants to browse, or when `suggested` is empty.
   - **Root**: which folder holds your clones? Default `roots[0]`. On a different answer, rerun
     `detect --root <dir>` and offer the new `suggested` before moving on.
   - **Changes**: how should an agent change one of your repos from here?
     `worktree`: a new git worktree per task at `<repo>.worktrees/<branch>`, beside the clone. The clone stays on its
     default branch, so several agents can work in one repo at once.
     `branch`: a branch in the clone itself. One task per repo at a time.
   - **Agents**: which coding agents do you start in this repo (`claude`, `codex`, `cursor`, others)?

   Done when the developer has answered all four.

3. **Catalogue.** Every chosen repo must be a name in `repos.json`. For one that is missing (it appears in
   `uncatalogued`, or the developer named it), add its entry: `name`, `area` (a heading from the `catalog` output), and
   `about` (one line taken from that repo's README). Tell the developer this edits the shared catalogue and needs a
   pull request to this repo.

4. **Write.** Run
   `node tools/home.mjs init --repos <a,b,c> --root <dir> --changes <worktree|branch> --agents <a,b>`.
   A clone whose folder has another name is found by its remote; pass `--path <repo>=<dir>` for a clone outside the
   root. With `claude` among the agents, `init` also lists each cloned repo in `.claude/settings.local.json` so Claude
   Code can read and edit there without asking per file; in `worktree` mode it creates each `<repo>.worktrees` folder
   and lists that too. Tell the developer what it wrote. Done when the command prints the repo list.

5. **Clone.** For each repo printed as `not cloned`, ask whether to clone it now, then run
   `node tools/home.mjs clone <repo>...` for the ones they want.

6. **Slack.** Run `node tools/home.mjs slack`. For each agent in the profile it says whether that agent reaches Slack's
   MCP server: a server the developer added, Slack's own Claude Code plugin and the claude.ai Slack connector all count.
   Slack tools (`slack_search_public`, `slack_read_user_profile`...) that already work in this session count too. When
   every agent is `connected`, say so and go to step 7. Otherwise ask whether to connect their agents to the JFP Slack
   workspace, `jfp-digital.slack.com`, so agents can search and read threads and channels while they work. Skipping is
   fine: this step runs on its own later. On yes:
   - Run `node tools/home.mjs slack --connect`. It adds Slack's server (`https://mcp.slack.com/mcp`) to each agent's
     user config, so it loads in every repo they start an agent in: `claude mcp add --scope user` for Claude Code, an
     entry in `~/.cursor/mcp.json` for Cursor. Nothing is committed and no token is shared: each developer signs in
     with their own Slack account. Slack's server only accepts sign-in from apps Slack registered, and Slack has none
     for Codex yet: tell a Codex user to use Claude Code or Cursor for Slack work.
   - Sign them in, for each agent the output says `needs sign-in`. Claude Code: `claude mcp login slack` refuses to
     run without a terminal, so run it yourself in the background under one: `script -qfc "claude mcp login slack"
     /dev/null` (macOS: `script -q /dev/null claude mcp login slack`). It opens the browser and waits on
     `localhost:3118`; read the sign-in link from its output and show it to the developer in full, in case the browser
     did not open. Tell them to pick the jfp-digital workspace and Allow, and wait for the command to exit. Over SSH the
     callback cannot reach the remote machine: the developer runs `claude mcp login slack --no-browser` in their own
     terminal instead, opens the link, and pastes back the address the browser ends on. Cursor: they run
     `cursor-agent mcp login slack`, or in Cursor open Settings, MCP, `slack`, Connect, and approve the server when
     Cursor asks.
   - When Slack refuses the sign-in because the app is not approved, a jfp-digital Slack admin has to approve the Claude
     or Cursor app for MCP: tell the developer, and go on to step 7.
   - Run `node tools/home.mjs slack` again. Done when each agent they wanted connected says `connected`. Tell them a
     session started before the sign-in, this one included, sees the Slack tools after a restart.

7. **People.** `people.json` (shared, committed) maps each developer's GitHub logins to their Slack member id, so
   agents can turn a pull request's author into a Slack mention and back. `node tools/home.mjs who <login>` shows
   their entry, if any. Gather:
   - Their Slack member id (`U...`). With Slack tools in this session, call `slack_read_user_profile` with no user id
     and `response_format: "detailed"`: it returns the signed-in user's own profile, whose `User ID` is the id and
     `Username` the handle (the concise format leaves both out). Without Slack tools, ask for it: in Slack, their
     profile, the ⋮ menu, Copy member ID. A developer who has neither can skip the id; their entry then holds GitHub
     alone.
   - Their Slack handle (`Username` above), when they want it recorded.
   - Any other GitHub account whose pull requests count as theirs: a bot or agent account (`siyang-bot`,
     `siyang-app[bot]`).

   Run `node tools/home.mjs me --slack <U...> --handle <handle> --github <other-login>`, leaving out what they did not
   give. It reads their login and name from `gh api user`, adds or updates their entry from `origin/main` in a new
   worktree on branch `people/<login>`, commits, pushes and opens the pull request, then prints its link. An entry
   that is already current opens nothing. When it cannot push or open the pull request (no `gh` sign-in, no write
   access to JesusFilm/home), it prints where the commit waits and the commands that finish it: pass them on. Tell the
   developer the pull request needs a review and merge, like any `repos.json` change.

8. **Confirm.** Show the developer the output of `node tools/home.mjs repos`, and `slack` when step 6 ran. Tell them two
   things: Claude Code picks up newly listed directories and MCP servers on its next start, and `add` / `drop` or this
   skill changes the profile, Slack and their people entry later.
