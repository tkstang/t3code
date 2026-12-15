#!/bin/zsh
# Trial-merges the fork onto a new upstream nightly without touching any branch or worktree.
#   fork/dry-run.sh <new-tag> [<old-nightly>]
# Merges each tkstang/<feature>-<old> branch (fork/features.tsv order) and the combined branch
# onto <new-tag> with `git merge-tree`, names the first feature that conflicts, and prints the
# "Ports" notes from the conflicting features' docs. Exit 1 when anything conflicts.
cd "${0:A:h}/.." || exit 1
tag=$1 old=$2
git rev-parse -q --verify "$tag^{commit}" > /dev/null ||
  { echo "usage: fork/dry-run.sh <new-tag> [<old-nightly>] (fetch tags first)"; exit 2; }
if [[ -z $old ]]; then
  old=$(git for-each-ref --format='%(refname:short)' 'refs/heads/tkstang/custom-*' |
    sed 's/.*custom-//' | grep -E '^[0-9]+$' | sort -n | tail -1)
fi
combined=tkstang/custom-$old
git rev-parse -q --verify "$combined^{commit}" > /dev/null || { echo "no branch $combined"; exit 2; }
features=$(git show "$combined:fork/features.tsv" 2> /dev/null || cat fork/features.tsv)

# Files that conflict when <ref> merges onto the tag; empty when it merges clean.
conflicts() { git merge-tree --write-tree --name-only --no-messages "$tag" "$1" | tail -n +2; }

echo "# Dry run: $combined onto $tag"
echo
first= seen=() conflicted=()
for line in ${(f)features}; do
  [[ -z $line || $line == \#* ]] && continue
  feature=${line%%$'\t'*} branch=tkstang/$feature-$old
  if ! git rev-parse -q --verify "$branch^{commit}" > /dev/null; then
    echo "- $feature: no branch $branch"; continue
  fi
  files=(${(f)"$(conflicts $branch)"})
  # A stacked branch carries the features below it, so report only files new to this one.
  new=(${files:|seen})
  seen+=($files)
  if (( ${#new} == 0 )); then echo "- $feature: clean"; continue; fi
  echo "- $feature: conflicts in ${(j:, :)new}"
  conflicted+=($feature)
  [[ -z $first ]] && first=$feature
done
all=(${(f)"$(conflicts $combined)"})
echo
if (( ${#all} == 0 )); then echo "The combined branch merges clean."; exit 0; fi
echo "The combined branch conflicts in ${#all} files: ${(j:, :)all}."
[[ -n $first ]] && echo "First conflicting feature: $first."
# Notes from earlier ports, kept under "## Ports" in each feature doc, for the features that conflict.
for feature in $conflicted; do
  notes=$(git show "$combined:fork/features/$feature.md" 2> /dev/null |
    awk '/^## Ports/ { keep = 1; next } /^## / { keep = 0 } keep')
  [[ -n ${notes//[[:space:]]/} ]] && { echo; echo "## Port notes: $feature"; echo "$notes"; }
done
exit 1
