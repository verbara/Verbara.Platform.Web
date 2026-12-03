#!/usr/bin/env bash
# runtime-boundary-held.sh — which runtime-boundary packages a Dependabot PR updates.
#
# Reads DEPS (dependabot/fetch-metadata's `dependency-names`: comma-separated, possibly with
# spaces) and BOUNDARY_PACKAGES (space-separated names). Prints one line, `held=<names>`, for
# $GITHUB_OUTPUT: the boundary packages the PR updates, space-separated, or empty when none.
# Names match exactly, never as a substring: `@microsoft/signalr-protocol-msgpack` is not
# `@microsoft/signalr`. An empty BOUNDARY_PACKAGES is an error (exit 2), so a broken env line
# cannot turn the hold off silently.
#
# verbara-meta ADR-0030, addendum 2026-12-03: these packages talk to the server in production
# and are measured against a real Platform before they merge.
set -euo pipefail

if [ -z "${BOUNDARY_PACKAGES:-}" ]; then
  echo "runtime-boundary-held: BOUNDARY_PACKAGES is empty" >&2
  exit 2
fi

held=""
IFS=',' read -ra names <<< "${DEPS:-}"
for raw in "${names[@]}"; do
  name="${raw#"${raw%%[![:space:]]*}"}"
  name="${name%"${name##*[![:space:]]}"}"
  [ -z "$name" ] && continue
  for boundary in $BOUNDARY_PACKAGES; do
    if [ "$name" = "$boundary" ]; then
      held="${held:+$held }$name"
    fi
  done
done
echo "held=$held"
