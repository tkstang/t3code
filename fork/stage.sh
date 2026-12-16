#!/bin/zsh
# Copies apps/web/dist to ~/t3-frontends/custom-<nightly> on <ssh-host>, beside the build in use.
set -e
cd "${0:A:h}/.."
host=$1 nightly=$2
[[ -n $host && $nightly == <-> ]] || { echo "usage: fork/stage.sh <ssh-host> <nightly>"; exit 2; }
git diff --quiet HEAD || { echo "uncommitted changes"; exit 1; }
dist=apps/web/dist target=t3-frontends/custom-$nightly
[[ -f $dist/index.html ]] || { echo "no build in $dist"; exit 1; }
fork/check-build.sh $nightly || { echo "build check failed; not staged"; exit 1; }
cat > $dist/BUILD-INFO.txt <<INFO
Custom T3 combined build
Branch: $(git branch --show-current)
Commit: $(git rev-parse HEAD)
Upstream: $(git describe --tags --abbrev=0 --match "*nightly*.$nightly")
Staged: $(date -u +%Y-%m-%dT%H:%MZ)
Load: View > Use Custom Frontend... > this folder. Revert: View > Restore Bundled Frontend.
INFO
ssh $host "mkdir -p ~/t3-frontends && mkdir ~/$target"
rsync -a $dist/ $host:$target/
differences=$(rsync -anci --delete $dist/ $host:$target/ | wc -l | tr -d ' ')
echo "staged $host:~/$target, $differences differences from the build"
[[ $differences == 0 ]]
