#!/bin/zsh
# Copies apps/web/dist to ~/Code/t3-frontends/custom-<nightly> on <ssh-host>, beside the build in use,
# then removes builds older than the three newest nightlies and all but the newest backup.
set -e
cd "${0:A:h}/.."
host=$1 nightly=$2
[[ -n $host && $nightly == <-> ]] || { echo "usage: fork/stage.sh <ssh-host> <nightly>"; exit 2; }
git diff --quiet HEAD || { echo "uncommitted changes"; exit 1; }
dist=apps/web/dist target=Code/t3-frontends/custom-$nightly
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
ssh $host "mkdir -p ~/Code/t3-frontends && mkdir ~/$target"
rsync -a $dist/ $host:$target/
differences=$(rsync -anci --delete $dist/ $host:$target/ | wc -l | tr -d ' ')
echo "staged $host:~/$target, $differences differences from the build"
[[ $differences == 0 ]]
# Keep the builds for the three newest nightlies and the newest backup; remove older custom-* folders.
ssh $host zsh -s <<'PRUNE'
cd ~/Code/t3-frontends || exit 0
builds=(custom-<->(/N)) backups=(custom-<->-backup-*(/Nom))
nightlies=(${(nO)builds#custom-})
old=(${nightlies[4,-1]/#/custom-} ${backups[2,-1]})
(( ${#old} )) || exit 0
rm -rf -- $old
echo "removed older builds: $old"
PRUNE
