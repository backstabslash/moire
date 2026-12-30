#!/bin/sh
# Records the files as they are now and prints a review's snapshot fields. Never touches the staging area.
#   snapshot.sh                        work since this worktree's newest review, or since HEAD
#   snapshot.sh since <commit>         work already committed, from the commit before it
#   snapshot.sh update <id> <path>...  moves a review's end on to the files changed after it, paths from the repo's root
set -eu

fail() {
  echo "snapshot.sh: $1" >&2
  exit 1
}
text() { tr -d '\n' <"$1" | sed -n "s/.*\"$2\" *: *\"\([^\"]*\)\".*/\1/p"; }
escaped() { printf %s "$1" | sed 's/[\\"]/\\&/g'; }
hash() { tr -d '\n' <"$1" | sed -n "s/.*\"$2\" *: *\"\([0-9a-f]\{40,64\}\)\".*/\1/p"; }

top=$(git rev-parse --show-toplevel) || fail "run it inside the repo"
common=$(cd "$(git rev-parse --git-common-dir)" && { pwd -W 2>/dev/null || pwd; })
reviews="$common/moire/reviews"
mkdir -p "$reviews"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if [ "${1:-}" = update ]; then
  [ $# -ge 3 ] || fail "say which review and every file you changed: update <id> <path>..."
  file="$reviews/$2.json"
  [ -f "$file" ] || fail "there's no review $2"
  above=$(grep -l "\"after\" *: *\"$2\"" "$reviews"/*.json | head -n 1 || true)
  [ -z "$above" ] || fail "$(basename "$above" .json) is stacked on $2, so record the fix in that one"
  end=$(hash "$file" end)
  shift 2
  GIT_INDEX_FILE="$tmp/index" git read-tree "$end" 2>/dev/null || fail "git has deleted that review's snapshot, so write a new review"
  (cd "$top" && GIT_INDEX_FILE="$tmp/index" git add -A -- "$@") || fail "git couldn't record those files, so nothing was saved"
  now=$(GIT_INDEX_FILE="$tmp/index" git write-tree)
  [ "$now" != "$end" ] || fail "those files are the same as in the review, so leave its end alone"
  # The fix is here now, and Moire shows uncommitted work only in the worktree a review names.
  [ "$(text "$file" worktree)" = "$top" ] || echo "\"worktree\": \"$(escaped "$top")\","
  printf '"end": "%s"\n' "$now"
  exit
fi

head=$(git rev-parse -q --verify 'HEAD^{commit}' || true)
if [ "${1:-}" = since ]; then
  head=$(git rev-parse -q --verify "${2:-}^{commit}") || fail "there's no commit ${2:-}"
elif [ $# -gt 0 ]; then
  fail "use no arguments, since <commit>, or update <id> <path>..."
fi

# Keeps the time, or git can miss an edit made in the last second.
real=$(git rev-parse --git-path index)
[ ! -f "$real" ] || cp -p "$real" "$tmp/index"
(cd "$top" && GIT_INDEX_FILE="$tmp/index" git add -A) || fail "git couldn't record every file, so nothing was saved. Fix what it says above first"
end=$(GIT_INDEX_FILE="$tmp/index" git write-tree)

changed() { git diff-tree -r --no-renames --name-only "$1" "$2" | LC_ALL=C sort; }
# Whether a review's work, from tree $1 to tree $2, is still here. Another branch can start from the same commit without it.
here() {
  changed "$base" "$2" >"$tmp/all"
  changed "$1" "$2" | LC_ALL=C comm -12 - "$tmp/all" >"$tmp/work"
  [ -s "$tmp/work" ] || cp "$tmp/all" "$tmp/work"
  changed "$2" "$end" | LC_ALL=C comm -23 "$tmp/work" - >"$tmp/intact"
  [ ! -s "$tmp/intact" ] || return 0
  changed "$base" "$end" | LC_ALL=C comm -23 "$tmp/work" - >"$tmp/undone"
  [ ! -s "$tmp/undone" ] || return 1
  # Every file was edited again, so all that can tell is whether another branch has the work.
  ! git log --all --format=%T ${head:+^HEAD} | grep -qx "$2"
}

after=
if [ -n "$head" ]; then start=$(git rev-parse "$head^{tree}"); else start=$(git hash-object -t tree /dev/null); fi
base=$start
for file in "$reviews"/*.json; do
  case $file in *'*.json' | *.answers.json) continue ;; esac
  [ "$(text "$file" worktree)" = "$top" ] && [ "$(hash "$file" head)" = "$head" ] || continue
  below=$(hash "$file" end)
  from=$(hash "$file" start)
  git cat-file -e "$below" 2>/dev/null && git cat-file -e "$from" 2>/dev/null || continue
  here "$from" "$below" || continue
  start=$below
  after=$(basename "$file" .json)
done

[ "$start" != "$end" ] || fail "nothing has changed since ${after:-HEAD}. If you've committed the work, use: since <the commit before it>"

echo "diff: git diff $start $end"
echo "save to: $reviews/$(date +%Y%m%d-%H%M)-<name>.json"
echo "fields:"
echo '  "format": 1,'
echo "  \"worktree\": \"$(escaped "$top")\","
[ -z "$head" ] || echo "  \"head\": \"$head\","
echo "  \"start\": \"$start\","
echo "  \"end\": \"$end\","
[ -z "$after" ] || echo "  \"after\": \"$after\","
echo '  "updates": []'
