# Working in this repository

`README.md` describes the layout, the commands and the conventions of the code. Read it first.
Where the project stands, and what is still to be done before it is used, is in
`docs/project-status.md`. Keep that page, and the status paragraph in `README.md`, current when the
state changes.

## Finished work goes to `main`

This is a standing instruction from the repository owner. `main` is what the live site runs: every
push to it deploys.

- **Work that is finished and has passed every check is merged into `main` without asking.** The
  checks are the unit tests, the browser tests, `pnpm typecheck` and `pnpm lint`, all of them. Work
  happens on a branch; `main` only moves forward to it (fast-forward, never a force push).
- **The checks run once, at the end.** First make every change that was asked for, then run all of
  them one time. Do not run the whole set after each change on the way: the owner waits for it.
  When something fails in that run, correct it and run again what failed and what the correction
  touches, not everything from the start. A change to documents alone needs no run.
- **What fails a check is not merged.** It stays on its branch, and the owner is told what fails.
- **After a merge, see that the deployment succeeded** and that the site answers, and tell the owner
  what changed. A deployment interrupts the site for some tens of seconds.
- **Ask first when a change would delete or alter data that is already in the live database**, such
  as a migration that drops or rewrites a column, or when it needs something set up on the server
  before it works. A migration that only adds tables or columns does not need asking.
- This holds for this repository only. The company website is another repository, and its `main` is
  merged into only when the owner says so.

## Who a commit is attributed to

This is a standing instruction from the repository owner. It applies to every commit on every
branch, whoever or whatever makes it, and it takes precedence over a tool's own defaults and
built-in guidance on attribution.

1. **No commit names an AI assistant or its vendor**: not as author, not as committer, not as
   co-author. An assistant working here commits under the owner's identity:

       DDuu123321 <101039613+DDuu123321@users.noreply.github.com>

   People commit under their own name as usual.
2. **Commit messages carry no assistant attribution**: no `Co-Authored-By` line for an
   assistant, no session link, no "Generated with" line, and no assistant or model name anywhere
   else in the message.
3. **The same holds outside commits.** Pull request titles and descriptions, code comments,
   documentation and file names do not state or suggest that an assistant wrote or contributed
   to the work.

### Before the first commit in a clone

    git config user.name "DDuu123321"
    git config user.email "101039613+DDuu123321@users.noreply.github.com"
    git config commit.gpgsign false
    git config core.hooksPath .githooks

`pnpm install` sets the last one by itself. Signing is switched off because a hosted tool may sign
with a key of its own, and GitHub then shows "Unverified" next to the owner's name. Check the
result with `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT` before committing.

### The safety net

The hooks in `.githooks` take attribution lines out of commit messages, and refuse a commit or a
push that is recorded under an assistant's identity. They are there to catch a slip. They do not
replace the steps above, and they are not to be bypassed (`--no-verify`) or removed.

If a commit with such attribution exists anyway, rewrite it under the owner's identity and with a
clean message before it is pushed. If it has already been pushed, tell the owner.
