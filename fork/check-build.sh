#!/bin/zsh
# Checks the combined build before staging: every feature branch for <nightly> is merged into
# HEAD, and apps/web/dist holds each feature's marker (fork/features.tsv). Read-only.
cd "${0:A:h}/.." || exit 1
nightly=$1
[[ $nightly == <-> ]] || { echo "usage: fork/check-build.sh <nightly>"; exit 2; }
dist=apps/web/dist
[[ -f $dist/index.html ]] || { echo "no build in $dist"; exit 1; }
failed=0
while IFS=$'\t' read -r feature marker; do
  [[ -z $feature || $feature == \#* ]] && continue
  branch=tkstang/$feature-$nightly
  if ! git rev-parse -q --verify "$branch^{commit}" > /dev/null; then
    echo "MISSING  $feature: no branch $branch"; failed=1; continue
  fi
  if ! git merge-base --is-ancestor "$branch" HEAD; then
    echo "MISSING  $feature: $branch is not merged into HEAD"; failed=1; continue
  fi
  if [[ $marker != - ]] && ! grep -rqF --include='*.js' -- "$marker" $dist; then
    echo "MISSING  $feature: the build lacks \"$marker\" (rebuild from HEAD?)"; failed=1; continue
  fi
  echo "ok       $feature"
done < fork/features.tsv
# The build must postdate the commit it claims to hold.
if [[ $(stat -f %m $dist/index.html) -lt $(git log -1 --format=%ct HEAD) ]]; then
  echo "STALE    $dist is older than HEAD; rebuild"; failed=1
fi
exit $failed
