# Where the tree names the product, for Decision 108

Captured 2026-12-14 4:59 PM PT, at main c4e3280, for Decision 108 (issue 176). Each read is run from the repository root.

## Does the hygiene deny-list refuse the name?

Command: `grep -ci retiomi "$PLANNER_DENYLIST"` (the deny-list file outside the tree that `pnpm hygiene` reads). Exit status 1 (grep exits 1 when it counts nothing).

```
0
```

## Where the name is already in the tree

Command: `git grep -il retiomi HEAD -- .`. Exit status 0.

```
docs/briefs/175.md
```

## The lines that still describe the product as unnamed or private

Command: `git grep -n -E 'working name|\[Product name\]|once chosen|Private, pre-release|Private repository until' HEAD -- README.md NOTICE TRADEMARKS.md AGENTS.md docs/retirement-planner-spec.md` (lines cut at 160 characters). Exit status 0.

```
AGENTS.md:23:- Private repository until the owner says otherwise. The owner said build on 2026-11-02; Phase 1 of the spec is the scope. Do not add a public remo
NOTICE:1:Retirement planner (working name)
README.md:1:# [Product name]
README.md:43:Private, pre-release. Phase 1 of `docs/retirement-planner-spec.md` is built: engine, location packs for the US and a set of states and cities, esti
TRADEMARKS.md:4:project's names, logos, or marks. The product name and logo, once chosen,
```

## What the placeholder theme calls the app

Command: `git grep -n -E "productName|footerLine" HEAD -- apps/web/src/theme/placeholder.ts`. Exit status 0.

```
apps/web/src/theme/placeholder.ts:6:  productName: 'Retirement Planner',
apps/web/src/theme/placeholder.ts:7:  footerLine: 'Open-source planner. Demonstration only.',
```

## Review passes

- A2, Codex redline at 976d93e: REJECTED, one MAJOR. Accepted: the draft's edit script spliced amended Decision 30 into the end of Decision 29, cutting Decision 29's last clause and keeping Decision 30's old closing sentence ("Naming is handled outside this spec"). Fixed by rebuilding the edits from main's file with whole-line replacements: Decision 29 is byte-identical to main, Decision 30 is its own line, and the stale sentence is gone. Consistency pass (Claude): `git diff c4e3280` touches only lines 11, 30, the new 108 and the new 20d; Decision 30 now calls the logo, icon, palette, type and footer line "brand assets" and treats the name separately, so `AGENTS.md`'s "no brand assets" rule still holds as written; Decisions 31 and 72 and D7 keep the product name of a branded theme out of the tree, which Decision 108 keeps.
- A4 pass 1 of 2, Codex at e1545e2: APPROVED, no findings. Pass 2 skipped: nothing left to fold.
