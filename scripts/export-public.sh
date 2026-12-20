#!/usr/bin/env bash
# Export one release tag to the public checkout as one commit, "Release <tag>" (issue 175).
#   bash scripts/export-public.sh <tag> <path to the public checkout>
# Run from this repository. The public checkout is a clone of the public repository kept OUTSIDE this one.
# In order: refuse bad arguments and an unsafe checkout; write the tag's files, without docs/briefs, into a
# temporary folder; run the hygiene gate and the secret scan there, over every file; build the commit in the
# public repository straight from that checked folder; bring the checkout's files up to date with it.
# The public checkout is not touched until both checks have passed, and no hook of its own runs.
# Publishing the commit is the owner's own act, done by hand in the public checkout: this script never sends
# anything anywhere.
set -euo pipefail
say() { printf 'export-public: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }

[ $# -eq 2 ] || die "usage: export-public.sh <tag> <path to the public checkout>"
tag="$1"; pub_arg="$2"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
src="$(git rev-parse --show-toplevel 2>/dev/null)" || die "run this from inside the repository being exported"
src="$(cd "$src" && pwd -P)"

# A tag is a ref of exactly this name: an expression such as v1.0.0~1 resolves to a commit and is not one.
git -C "$src" show-ref --verify --quiet -- "refs/tags/$tag" || die "$tag is not a tag of this repository"
commit="$(git -C "$src" rev-parse -q --verify "refs/tags/$tag^{commit}")" || die "$tag is not a tag of a commit in this repository"
# A tag cut before the CI hygiene script existed carries a workflow that fails in a repository with no deny-list.
git -C "$src" cat-file -e "$commit:scripts/ci-hygiene.sh" 2>/dev/null \
  || die "$tag does not carry scripts/ci-hygiene.sh, so its CI would fail in the public repository; export a later tag"

[ -d "$pub_arg" ] || die "the public checkout $pub_arg does not exist"
pub="$(cd "$pub_arg" && pwd -P)"
[ "$pub" != "$src" ] || die "the public checkout is this repository; give a separate clone of the public one"
case "$pub/" in "$src"/*) die "the public checkout $pub is inside this repository; keep it outside";; esac
top="$(git -C "$pub" rev-parse --show-toplevel 2>/dev/null)" || die "the public checkout $pub is not a git repository"
[ "$(cd "$top" && pwd -P)" = "$pub" ] || die "the public checkout $pub is not a git repository root"
shared() { (cd "$(git -C "$1" rev-parse --path-format=absolute --git-common-dir)" && pwd -P); }
[ "$(shared "$pub")" != "$(shared "$src")" ] || die "the public checkout $pub is a worktree of this repository; give a clone of the public one"
pubgit="$(git -C "$pub" rev-parse --absolute-git-dir)" || die "could not find the public checkout's git directory"

# The checkout must be exactly its last commit. Git can be told to leave files out of a plain status (a display
# setting, or a per-file flag), so the options are forced and a flagged file is refused.
flags="$(git -C "$pub" ls-files -v)" || die "could not read the index of the public checkout $pub"
! grep -q '^[^H]' <<<"$flags" || die "the public checkout $pub has files flagged assume-unchanged or skip-worktree; clear the flags first"
found="$(git -C "$pub" status --porcelain --ignored --untracked-files=all)" || die "could not read the state of the public checkout $pub"
[ -z "$found" ] \
  || die "the public checkout $pub has uncommitted, untracked or ignored files; it must hold tracked files only"

# One commit per release: a tag already exported is not exported again.
parent="$(git -C "$pub" rev-parse -q --verify HEAD || true)"
if [ -n "$parent" ]; then
  # read whole, then searched: a pipe into grep -q can end git early, and pipefail would then hide the match
  subjects="$(git -C "$pub" log --format=%s)" || die "could not read the history of the public checkout $pub"
  ! grep -qxF -- "Release $tag" <<<"$subjects" || die "$tag is already exported: the public checkout has a commit \"Release $tag\""
fi

# The address checked is the one git will write: the shell's own author variables are dropped, and git is asked
# which author and committer the commit would carry (author.email and committer.email outrank user.email).
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL EMAIL
noreply="must be a GitHub no-reply address ending @users.noreply.github.com; set user.email there with git config"
case "$(git -C "$pub" config user.email || true)" in
  ?*@users.noreply.github.com) ;;
  *) die "the public checkout's user.email $noreply";;
esac
for who in AUTHOR COMMITTER; do
  case "$(git -C "$pub" var "GIT_${who}_IDENT" 2>/dev/null || true)" in
    *"@users.noreply.github.com> "*) ;;
    *) die "the public checkout's author and committer address $noreply";;
  esac
done

list="${PLANNER_DENYLIST:-$HOME/.config/retirement-planner/denylist.txt}"
[ -f "$list" ] && [ -r "$list" ] || die "deny-list is not a readable file at $list (set PLANNER_DENYLIST)"
list="$(cd "$(dirname "$list")" && pwd -P)/$(basename "$list")"
scanner="$(command -v "${GITLEAKS_BIN:-gitleaks}" 2>/dev/null)" || die "secret scanner not found: ${GITLEAKS_BIN:-gitleaks} (install gitleaks, or set GITLEAKS_BIN)"
case "$scanner" in /*) ;; *) scanner="$PWD/$scanner";; esac
[ -f "$scanner" ] && [ -x "$scanner" ] || die "secret scanner not found: $scanner (install gitleaks, or set GITLEAKS_BIN)"

# The snapshot: the tag's files without docs/briefs, in a temporary folder outside both repositories.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/tree"
git -C "$src" archive --format=tar "$commit" | tar -x -C "$work/tree"
rm -rf "$work/tree/docs/briefs"

# The hygiene gate lists the files of the repository it runs in, so the snapshot is one while the gate runs.
git -C "$work/tree" init -q
git -C "$work/tree" add -A -f
(cd "$work/tree" && PLANNER_DENYLIST="$list" bash "$here/check-hygiene.sh") \
  || die "the hygiene gate failed on the exported files; nothing was written to the public checkout"
rm -rf "$work/tree/.git"
(cd "$work/tree" && "$scanner" dir --redact --no-banner .) \
  || die "the secret scan failed on the exported files; nothing was written to the public checkout"

# The commit is built from the checked snapshot, in an index of its own, and compared with the tag entry by entry.
GIT_INDEX_FILE="$work/index" git --git-dir="$pubgit" --work-tree="$work/tree" add -A -f
tree="$(GIT_INDEX_FILE="$work/index" git --git-dir="$pubgit" write-tree)"
want="$(git -C "$src" ls-tree -r "$commit")"
want="$(grep -v "$(printf '\t')docs/briefs/" <<<"$want" || true)"
have="$(git --git-dir="$pubgit" ls-tree -r "$tree")"
[ "$want" = "$have" ] || die "the tree built for the commit is not the tag's files without docs/briefs; nothing was committed"

# No hook of the public checkout runs: a hook could add to the checkout after the checks (one fires on every ref update).
nohooks=(-c core.hooksPath=/dev/null)
if [ -n "$parent" ]; then
  new="$(git --git-dir="$pubgit" commit-tree "$tree" -p "$parent" -m "Release $tag")"
  git "${nohooks[@]}" --git-dir="$pubgit" update-ref -m "export-public: Release $tag" HEAD "$new" "$parent"
else
  new="$(git --git-dir="$pubgit" commit-tree "$tree" -m "Release $tag")"
  git "${nohooks[@]}" --git-dir="$pubgit" update-ref -m "export-public: Release $tag" HEAD "$new"
fi
git "${nohooks[@]}" -C "$pub" reset -q --hard HEAD \
  || die "committed \"Release $tag\" ($new), but the files in $pub could not be brought up to date; run git reset --hard there"
say "committed \"Release $tag\" in $pub ($(git -C "$pub" rev-parse --short HEAD)); read it, then publish it yourself from there"
