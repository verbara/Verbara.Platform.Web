#!/usr/bin/env bash
# test_runtime_boundary_held.sh — unit tests for scripts/ci/runtime-boundary-held.sh, the step
# that keeps dependabot-auto-merge.yml from merging a runtime-boundary package. Both directions
# are tested: a boundary package alone or inside a group is held, and an ordinary update, a
# look-alike name or an empty list is not. An empty BOUNDARY_PACKAGES must fail, not pass.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HELD="$SCRIPT_DIR/../ci/runtime-boundary-held.sh"
BOUNDARY='@microsoft/signalr sip.js'

fails=0
pass=0

# expect_out <description> <deps> <expected-line>
expect_out() {
  local desc="$1" deps="$2" want="$3" got
  got="$(DEPS="$deps" BOUNDARY_PACKAGES="$BOUNDARY" bash "$HELD")"
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1))
  else
    echo "FAIL: $desc — expected '$want', got '$got'"
    fails=$((fails + 1))
  fi
}

expect_out "signalr alone is held" "@microsoft/signalr" "held=@microsoft/signalr"
expect_out "sip.js alone is held" "sip.js" "held=sip.js"
expect_out "signalr inside a security group is held" "react, @microsoft/signalr, zod" "held=@microsoft/signalr"
expect_out "both in one group are held" "sip.js,@microsoft/signalr" "held=sip.js @microsoft/signalr"
expect_out "spaces around names are ignored" "  sip.js  ,  vite " "held=sip.js"
expect_out "an ordinary group is not held" "react, react-dom, @types/react" "held="
expect_out "a look-alike name is not held" "@microsoft/signalr-protocol-msgpack" "held="
expect_out "a prefix of a boundary name is not held" "sip" "held="
expect_out "an empty list is not held" "" "held="

set +e
DEPS="sip.js" BOUNDARY_PACKAGES="" bash "$HELD" >/dev/null 2>&1
rc=$?
set -e
if [ "$rc" -eq 2 ]; then
  pass=$((pass + 1))
else
  echo "FAIL: an empty BOUNDARY_PACKAGES must exit 2, got $rc"
  fails=$((fails + 1))
fi

echo "runtime-boundary-held: $pass passed, $fails failed"
[ "$fails" -eq 0 ]
