#!/bin/zsh
# Moves the fork's features to a new nightly, one feature at a time, in fork/features.tsv order.
# Run it from the new combined worktree, using the old combined checkout's copy, since the new
# branches start without fork/:
#   git worktree add -b tkstang/custom-<new> <dir> <new-tag>; cd <dir>
#   <old-checkout>/fork/port.sh <old-nightly> <new-tag> all [<from-feature>]
#
# pick <feature>: makes tkstang/<feature>-<new> and cherry-picks the feature's own commits onto
#   its start point: the new tag; the new branch of the earlier feature it was built on
#   (needs-input on working-shelf-slots); or, when its old branch was made from the combined
#   branch (its history has a merge), tkstang/custom-<new>.
# merge <feature>: merges tkstang/<feature>-<new> --no-ff into tkstang/custom-<new>.
# all [<from-feature>]: pick and merge each feature from <from-feature> (default: the first) on.
# plan: prints each feature's start point and commit count, changing nothing.
#
# It stops on a conflict. For a pick: resolve, `git cherry-pick --continue`, then `merge <feature>`
# and `all <next-feature>`. For a merge: resolve, `git commit --no-edit`, then `all <next-feature>`.
# Turn on rerere first (fork/README.md) so resolutions from the last port replay.
set -eu
old=$1 tag=$2 cmd=$3 arg=${4:-}
new=${tag##*.}
cd "$(git rev-parse --show-toplevel)"
oldtag=$(git describe --tags --abbrev=0 --match "*nightly*.$old" tkstang/custom-$old)
combined=tkstang/custom-$new
features=(${(f)"$(git show tkstang/custom-$old:fork/features.tsv | grep -v '^#' | cut -f1)"})

busy() {
  [[ -e $(git rev-parse --path-format=absolute --git-path CHERRY_PICK_HEAD) ||
    -e $(git rev-parse --path-format=absolute --git-path MERGE_HEAD) ]]
}

# Sets start, base and picks for feature $1.
locate() {
  local f=$1 ob=tkstang/$1-$old
  start=$tag base=$oldtag
  if [[ -n $(git rev-list --first-parent --merges $oldtag..$ob) ]]; then
    base=$(git rev-list --first-parent --merges -1 $ob) start=$combined
  else
    local e
    for e in $features; do
      [[ $e == $f ]] && break
      local first=$(git rev-list --reverse --no-merges $oldtag..tkstang/$e-$old | head -1)
      if [[ -n $first ]] && git merge-base --is-ancestor $first $ob; then
        base=tkstang/$e-$old start=tkstang/$e-$new
      fi
    done
  fi
  picks=($(git rev-list --reverse --first-parent --no-merges $base..$ob))
}

pick() {
  locate $1
  git switch -q -C tkstang/$1-$new $start || return 1
  echo "$1: ${#picks} commits onto $start ($(git rev-parse --short HEAD))"
  git cherry-pick $picks
}

merge() {
  git switch -q $combined || return 1
  git merge -q --no-ff --no-edit -m "Merge branch 'tkstang/$1-$new' into $combined" tkstang/$1-$new
  echo "merged $1 -> $(git rev-parse --short HEAD)"
}

busy && { echo "finish the cherry-pick or merge in progress first"; exit 1; }
case $cmd in
  pick | merge) $cmd $arg ;;
  plan)
    for f in $features; do
      locate $f
      echo "$f: ${#picks} commits onto $start"
    done
    ;;
  all)
    started=0
    [[ -z $arg ]] && started=1
    for f in $features; do
      [[ $f == $arg ]] && started=1
      (( started )) || continue
      pick $f || { echo "stopped picking $f"; exit 1; }
      merge $f || { echo "stopped merging $f"; exit 1; }
    done
    echo "done: $combined at $(git rev-parse --short $combined)"
    ;;
  *) echo "usage: fork/port.sh <old-nightly> <new-tag> pick|merge <feature> | all [<from-feature>] | plan"; exit 2 ;;
esac
