#!/bin/zsh
# Full check of the combined branch. Prints each result and exits non-zero if any failed.
# `effect-tsgo vp check` is also the type check. Tests use the global vp: the local one loads
# Vitest twice when the path's capitalisation differs from the real folder's.
cd "${0:A:h}/.." || exit 1
bin=${VP_HOME:-$HOME/.local/share/vite-plus}/bin
logs=$(mktemp -d)
failed=0
step() {
  local name=$1; shift
  if "$@" > "$logs/$name.log" 2>&1; then echo "ok    $name"; else echo "FAIL  $name"; failed=1; fi
  grep -E "^(error|Found)|^ +(Test Files|Tests) |^ FAIL" "$logs/$name.log"
}
checks() { PATH=$PWD/node_modules/.bin:$bin:$PATH effect-tsgo vp check apps/web packages/client-runtime; }
runtime() { (cd packages/client-runtime && "$bin/vp" test run); }
web() { (cd apps/web && "$bin/vp" test run); }
build() {
  local nightly=$(git describe --tags --abbrev=0 --match 'v*nightly*')
  [[ -n $nightly ]] || return 1
  (cd apps/web && APP_VERSION=${nightly#v} "$bin/vp" run --no-cache build &&
    grep -rFq --include='*.js' "${nightly#v}" dist)
}
step check checks
step runtime-tests runtime
step web-tests web
step build build
echo "commit $(git rev-parse HEAD)$(git diff --quiet HEAD || echo ' plus uncommitted changes')"
echo "logs   $logs"
exit $failed
