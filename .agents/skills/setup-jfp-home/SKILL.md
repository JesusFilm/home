---
name: setup-jfp-home
description: "Set up or change this developer's home-repo profile: which JesusFilm repos they work in, where their clones live, how agents change a repo. Use when `tools/home.mjs` reports no profile, or the developer wants to add, drop or re-pick their repos."
---

# Set up the home repo

The **profile** (`.home/me.json`, gitignored) records how one developer uses this repo on one machine: their repos,
the folder their clones live in, how an agent changes a repo, and which coding agents they run. `tools/home.mjs` owns
the file and keeps it in the main checkout, which every worktree of this repo shares; write it only through the
commands below.

A developer who only wants to add or drop repos: `node tools/home.mjs add <repo>...` or `drop <repo>...`, then steps 5
and 6. Everything else (first run, a new machine, a moved clone folder) takes every step.

## Steps

1. **Detect.** Run `node tools/home.mjs detect`. The JSON holds `suggested` (catalogued repos, each with its reasons:
   pull requests the developer opened in the last 90 days, clones found on disk), `roots` (the folders searched),
   `clones`, `uncatalogued`, and the current `profile` if there is one. `ghAnswered: false` means GitHub could not be
   asked: tell the developer the suggestions come from disk alone.

2. **Interview.** Ask all four questions in one round, with the harness's question tool when it has one. Offer a
   default for each: the existing `profile` value, else the detected one.
   - **Repos**: which repos do you work in? List `suggested` with each repo's reasons. Add the output of
     `node tools/home.mjs catalog` when the developer wants to browse, or when `suggested` is empty.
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

6. **Confirm.** Show the developer the output of `node tools/home.mjs repos`. Tell them two things: Claude Code picks
   up newly listed directories on its next start, and `add` / `drop` or this skill changes the profile later.
