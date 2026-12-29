# Working on one package

You own one folder in `lib/`. Several people work in `~/dev/rgo-app` at once, on the same branch.

- Start with `AGENTS.md`. Then learn Blood from `~/.cache/rgo-app/blood-src`: read
  `skills/blood/SKILL.md`, then `skills/blood/references/traps.md`, `blood guide ui` for views,
  and the source and tests of any package you use. Blood is new. Look things up, don't guess.
- Put the toolchain on PATH:
  `export PATH=/nix/store/lcf1zmi4wp6449si2lrm458qy8gffwma-blood-0.0.26/bin:$PATH`
- Edit only `lib/NAME/`. Check with `tools/pkg NAME check|lint|test|run|build`. It compiles your
  working copy against the committed version of everything else, so others can't block you.
- Commit often, only your own folder, and only when `check` passes:
  `git add lib/NAME && git commit -m "feat(NAME): ..." -- lib/NAME`. No attribution trailers.
  If Git reports a lock, wait a second and retry. Never stash, reset, rebase or switch branches.
- Adding a Blood package: edit your `package.blood` and commit it together with an updated root
  `package.lock` (`blood pkg lock` at the root), after `tools/pkg look check` still passes.
- Keep the public names already in the file. Others code against them. Additions are fine.
- Never open `~/2ndbrain` or contact a real CouchDB or website. Use
  `~/.cache/rgo-app/fixture-vault`, read-only and private: copy it to a temp folder to write. Do not
  put its contents in the repository or in your report.
- Views: put a runnable demo in `app/NAME_demo.blood` (only `app` may use `std.sys.Host`; copy the
  shape of `app/find_demo.blood`) and run it with `tools/pkg app run app.NAME_demo.main`. It builds
  against your *committed* library. Look at real screenshots (`ui` `Window.screenshot`, or
  `/usr/sbin/screencapture -x -o -l<window id>`), fix what looks wrong, then close the window.
  Compare with `~/.cache/rgo-app/obsidian-reference.png`. That is the floor: aim for better.
- Do the work yourself, without subagents. Aim for 15 to 20 minutes, committing usable steps.
- Final report, short: commit SHAs, public API with signatures, what you verified and how, gaps.
