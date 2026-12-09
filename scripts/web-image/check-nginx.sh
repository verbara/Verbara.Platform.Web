#!/usr/bin/env bash
# Container check for the web image's nginx (H21, H14, N20 of the OpenSpec change
# the-console-account-and-session-surfaces-match-the-api).
#
# Usage: scripts/web-image/check-nginx.sh <image> [suffix]
#   GATEWAY_CONF=<path to Platform's docker/nginx-gateway.conf>  also checks the
#   compose gateway path in front of the image (optional).
#
# Runs the image on a throwaway Docker network next to a stub upstream (an
# nginx:alpine container aliased platform-api and realtime, see
# stub-upstream.conf), then checks, printing the evidence for each:
#   config   nginx -t passes in the image.
#   H21      a generated value in /reset-password?token= (and in the Referer's
#            query) and in /api/v1/events/stream?token= (upstream failing) never
#            reaches `docker logs`; the access log shows both paths and statuses.
#   H14      GET /api/v1/admin/users/<id> keeps the upstream's strong ETag and is
#            not compressed, with and without Accept-Encoding: gzip; a static
#            asset is still gzip-compressed.
#   N20      SignalR's negotiate POST /hubs/platform/negotiate reaches the
#            realtime upstream instead of a 405 from the static files, also with
#            the Kubernetes-shaped default upstream (KUBERNETES_SERVICE_HOST set,
#            namespace search domain, read-only root filesystem, uid 101).
#   W429     the WebChat widget is in the image (the SDK bundle, the embed page,
#            its stylesheet, no sourcemaps) and a WebSocket handshake to
#            /ws/webchat/<id> reaches platform-api with its Upgrade and
#            Connection headers instead of the console's index.html.
#   W426     the widget can run on a site of another domain: the embed page
#            sends a CSP with frame-ancestors * and no X-Frame-Options; the SDK
#            is served as JavaScript with Cross-Origin-Resource-Policy:
#            cross-origin; and neither location's headers reach the console's
#            own pages (GET /).
#   W433     the SDK, whose address never changes, is cached for minutes and
#            revalidated, never for a year as immutable.
#   KA       the web image reuses its connections to the services: repeated
#            requests to /api/, /hubs/ negotiate and /health arrive upstream on a
#            pooled connection (the stub's $connection_requests above 1) with an
#            empty Connection header, while /ws/ still sends Connection: upgrade
#            (W429); the image starts and serves the console with no realtime
#            service on the network.
#   NS       the image starts whatever resolv.conf holds: with no nameserver
#            (an empty resolv.conf bind-mounted over Docker's, platform-api in
#            /etc/hosts) and the default realtime name, it stays up, serves /
#            and answers 502 on /hubs/; a realtime name /etc/hosts lists
#            (--add-host) or an IPv4 address reaches the realtime service on a
#            pooled connection, with and without a nameserver.
#   CFA      the console (/ and a deep console route) and the widget demo page
#            are framed only by their own origin: CSP frame-ancestors 'self'
#            and X-Frame-Options SAMEORIGIN.
#   SR       the service routes stay inside, as on Platform's gateway: every
#            /api/[version/]internal and /api/[version/]csat/responses/{email,
#            sms} path, in any letter case, and any raw path with a dot segment
#            answers 404 from the image itself (no X-Stub-Upstream), sent with
#            curl --path-as-is; /api/v1/csat/responses/webchat and
#            /api/v1/queues still reach platform-api, and a non-service path
#            in upper case (/API/v1/admin/users/x) still gets the console.
# Every value is generated per run; never a real token. Everything the script
# creates carries the suffix and is removed on exit. Exit 0 only if every check
# passes.
set -euo pipefail

IMAGE=${1:?usage: check-nginx.sh <image> [suffix]}
SUFFIX=${2:-chk$RANDOM}
HERE=$(cd "$(dirname "$0")" && pwd)
STUB_IMAGE=${STUB_IMAGE:-nginx:alpine}
NET=vweb-net-$SUFFIX
STUB=vweb-stub-$SUFFIX
WEB=vweb-web-$SUFFIX
WEBK8S=vweb-webk8s-$SUFFIX
GW=vweb-gw-$SUFFIX
K8S_SEARCH=vweb-ns.svc.cluster.local
FAIL=0

cleanup() {
  docker rm -f "$STUB" "$WEB" "$WEBK8S" "$GW" "vweb-nort-$SUFFIX" "vweb-ns-$SUFFIX" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  [ -n "${NORESOLV_DIR:-}" ] && rm -rf "$NORESOLV_DIR"
}
trap cleanup EXIT

check() { # check <name> <ok:0|1> <detail>
  if [ "$2" = 0 ]; then echo "PASS $1 — $3"; else echo "FAIL $1 — $3"; FAIL=1; fi
}

rand() { od -An -N12 -tx1 /dev/urandom | tr -d ' \n'; }

port_of() { docker port "$1" 80/tcp 2>/dev/null | head -1 | sed 's/.*://'; }

wait_http() { # wait_http <container> <port>
  for _ in $(seq 1 50); do
    [ -n "$2" ] && curl -s -o /dev/null "http://127.0.0.1:$2/" && return 0
    sleep 0.2
  done
  echo "FAIL $1 never answered on port [$2]; its last log lines:"
  docker logs "$1" 2>&1 | tail -5
  FAIL=1
}

header() { # header <name> <curl -D dump>
  { grep -i "^$1:" <<<"$2" || true; } | head -1 | cut -d: -f2- | tr -d '\r' | sed 's/^ //'
}

echo "image:      $IMAGE ($(docker image inspect "$IMAGE" --format '{{.Id}}'))"
echo "stub image: $STUB_IMAGE ($(docker image inspect "$STUB_IMAGE" --format '{{index .RepoDigests 0}}' 2>/dev/null || echo 'not pulled'))"
echo "nginx:      $(docker run --rm --entrypoint nginx "$IMAGE" -v 2>&1)"

docker network create "$NET" >/dev/null
docker run -d --name "$STUB" --network "$NET" \
  --network-alias platform-api --network-alias realtime \
  --network-alias "platform-realtime.$K8S_SEARCH" \
  -v "$HERE/stub-upstream.conf:/etc/nginx/conf.d/default.conf:ro" "$STUB_IMAGE" >/dev/null

# --- config -----------------------------------------------------------------
cfg_out=$(docker run --rm --network "$NET" "$IMAGE" nginx -t 2>&1) && cfg_rc=0 || cfg_rc=$?
check "config: nginx -t" "$cfg_rc" "$(grep -E 'test is|emerg' <<<"$cfg_out" | tr '\n' ' ')"

docker run -d --name "$WEB" --network "$NET" --network-alias web -p 127.0.0.1::80 "$IMAGE" >/dev/null
P=$(port_of "$WEB")
wait_http "$WEB" "$P"

# --- H21 --------------------------------------------------------------------
RESET=$(rand)
SSE=$(rand)
reset_status=$(curl -s -o /dev/null -w '%{http_code}' \
  -H "Referer: http://console.example.test/forgot-password?token=$RESET&step=2" \
  "http://127.0.0.1:$P/reset-password?token=$RESET")
sse_status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  "http://127.0.0.1:$P/api/v1/events/stream?token=$SSE")
HUB=$(rand)
hub_status=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$P/hubs/platform?id=x&access_token=$HUB")
sleep 0.5
logs=$(docker logs "$WEB" 2>&1)
hub_count=$(grep -c "$HUB" <<<"$logs" || true)
reset_count=$(grep -c "$RESET" <<<"$logs" || true)
sse_count=$(grep -c "$SSE" <<<"$logs" || true)
echo "H21 requests: /reset-password -> $reset_status, /api/v1/events/stream -> $sse_status"
echo "H21 GET /hubs/platform?access_token= -> $hub_status"
echo "H21 log lines carrying the reset value: $reset_count; the SSE value: $sse_count; the hub value: $hub_count"
echo "--- docker logs (generated values replaced by <reset>/<sse>/<hub>, start-up lines dropped)"
sed -e "s/$RESET/<reset>/g" -e "s/$SSE/<sse>/g" -e "s/$HUB/<hub>/g" <<<"$logs" | grep -v 'docker-entrypoint\|^10-listen\|^20-envsubst\|^30-tune\|start worker\|using the\|built by\|OS: \|getrlimit\|nginx/1\.' || true
echo "---"
check "H21: reset value absent from logs" "$([ "$reset_count" = 0 ] && echo 0 || echo 1)" "$reset_count lines"
check "H21: SSE value absent from logs" "$([ "$sse_count" = 0 ] && echo 0 || echo 1)" "$sse_count lines"
check "H21: hub access_token absent from logs" "$([ "$hub_count" = 0 ] && echo 0 || echo 1)" "$hub_count lines"
access_reset=$(grep -c "\"GET /reset-password HTTP/1.1\" $reset_status " <<<"$logs" || true)
access_sse=$(grep -c "\"GET /api/v1/events/stream HTTP/1.1\" $sse_status " <<<"$logs" || true)
check "H21: access log shows /reset-password and its status" "$([ "$access_reset" -ge 1 ] && echo 0 || echo 1)" "$access_reset lines"
check "H21: access log shows /api/v1/events/stream and its status" "$([ "$access_sse" -ge 1 ] && echo 0 || echo 1)" "$access_sse lines"
referer_path=$(grep -c '"http://console.example.test/forgot-password"' <<<"$logs" || true)
check "H21: Referer logged as scheme, host and path" "$([ "$referer_path" -ge 1 ] && echo 0 || echo 1)" "$referer_path lines"

# --- H14 --------------------------------------------------------------------
USER_URL="http://127.0.0.1:$P/api/v1/admin/users/stub-user-g8"
plain=$(curl -s -o /dev/null -D - "$USER_URL")
gz=$(curl -s -o /dev/null -D - -H 'Accept-Encoding: gzip' "$USER_URL")
echo "H14 without Accept-Encoding: ETag=[$(header etag "$plain")] Content-Encoding=[$(header content-encoding "$plain")]"
echo "H14 with Accept-Encoding: gzip: ETag=[$(header etag "$gz")] Content-Encoding=[$(header content-encoding "$gz")]"
check "H14: strong ETag without gzip" "$([ "$(header etag "$plain")" = '"stub-strong-etag-7f3a9c"' ] && echo 0 || echo 1)" "$(header etag "$plain")"
check "H14: strong ETag with Accept-Encoding: gzip" "$([ "$(header etag "$gz")" = '"stub-strong-etag-7f3a9c"' ] && echo 0 || echo 1)" "$(header etag "$gz")"
check "H14: API response not compressed" "$([ -z "$(header content-encoding "$gz")" ] && echo 0 || echo 1)" "[$(header content-encoding "$gz")]"
ASSET=$(docker exec "$WEB" sh -c 'ls /usr/share/nginx/html/assets/*.js | head -1' | sed 's#/usr/share/nginx/html##')
static=$(curl -s -o /dev/null -D - -H 'Accept-Encoding: gzip' "http://127.0.0.1:$P$ASSET")
echo "H14 static $ASSET with gzip: Content-Type=[$(header content-type "$static")] Content-Encoding=[$(header content-encoding "$static")]"
check "H14: static asset still gzip-compressed" "$([ "$(header content-encoding "$static")" = gzip ] && echo 0 || echo 1)" "[$(header content-encoding "$static")]"

# --- N20 --------------------------------------------------------------------
negotiate() { # negotiate <port>
  curl -s -o /dev/null -D - -X POST -H 'Content-Type: text/plain;charset=UTF-8' \
    -H "Authorization: Bearer $(rand)" \
    "http://127.0.0.1:$1/hubs/platform/negotiate?negotiateVersion=1"
}
neg=$(negotiate "$P")
echo "N20 POST /hubs/platform/negotiate: $(head -1 <<<"$neg" | tr -d '\r') X-Stub-Upstream=[$(header x-stub-upstream "$neg")]"
check "N20: negotiate reaches the realtime upstream" "$([ "$(header x-stub-upstream "$neg")" = realtime ] && echo 0 || echo 1)" "$(head -1 <<<"$neg" | tr -d '\r')"

# Shaped like the Helm chart's web pod: the namespace search domain, a read-only
# root filesystem with emptyDirs at /var/cache/nginx and /var/run, uid 101 and
# no capabilities.
docker run -d --name "$WEBK8S" --network "$NET" --dns-search "$K8S_SEARCH" \
  -e KUBERNETES_SERVICE_HOST=10.96.0.1 --read-only \
  --tmpfs /var/cache/nginx:uid=101,gid=101 --tmpfs /var/run:uid=101,gid=101 \
  --user 101:101 --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1::80 "$IMAGE" >/dev/null
PK=$(port_of "$WEBK8S")
wait_http "$WEBK8S" "$PK"
negk=$(negotiate "$PK")
echo "N20 (Kubernetes-shaped) POST /hubs/platform/negotiate: $(head -1 <<<"$negk" | tr -d '\r') X-Stub-Upstream=[$(header x-stub-upstream "$negk")]"
# The stub also answers as `realtime`; check the rendered upstream really is the Kubernetes name.
k8s_upstream=$(docker exec "$WEBK8S" sh -c 'grep -o "server [^;]*" /var/run/verbara-realtime-upstream.conf' 2>/dev/null || true)
echo "N20 (Kubernetes-shaped) rendered: $k8s_upstream"
check "N20: Kubernetes default upstream is platform-realtime.<namespace search domain>" "$([ "$k8s_upstream" = "server platform-realtime.$K8S_SEARCH:5030 resolve" ] && echo 0 || echo 1)" "$k8s_upstream"
check "N20: negotiate reaches realtime with the Kubernetes default" "$([ "$(header x-stub-upstream "$negk")" = realtime ] && echo 0 || echo 1)" "$(head -1 <<<"$negk" | tr -d '\r')"

# --- W429 -------------------------------------------------------------------
sdk_status=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$P/webchat/v1/verbara-webchat.js")
embed_page=$(curl -s "http://127.0.0.1:$P/webchat/embed/")
embed_css=$(grep -o '/webchat/embed/assets/[^"]*\.css' <<<"$embed_page" | head -1 || true)
css_status=$( [ -n "$embed_css" ] && curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$P$embed_css" || echo none)
maps=$(docker exec "$WEB" sh -c 'find /usr/share/nginx/html/webchat -name "*.map" | wc -l' 2>/dev/null || echo error)
echo "W429 GET /webchat/v1/verbara-webchat.js -> $sdk_status; embed stylesheet [$embed_css] -> $css_status; sourcemaps under webchat/: $maps"
check "W429: SDK bundle served" "$([ "$sdk_status" = 200 ] && echo 0 || echo 1)" "$sdk_status"
check "W429: embed page links a stylesheet that is served" "$([ "$css_status" = 200 ] && echo 0 || echo 1)" "[$embed_css] $css_status"
check "W429: no sourcemaps under webchat/" "$([ "$maps" = 0 ] && echo 0 || echo 1)" "$maps"
ws=$(curl -s -o /dev/null -D - --max-time 10 --http1.1 \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
  -H "Sec-WebSocket-Key: $(head -c 16 /dev/urandom | base64)" \
  "http://127.0.0.1:$P/ws/webchat/$(rand)" || true)
echo "W429 WebSocket handshake /ws/webchat/<id>: $(head -1 <<<"$ws" | tr -d '\r') X-Stub-Upstream=[$(header x-stub-upstream "$ws")] X-Stub-Upgrade=[$(header x-stub-upgrade "$ws")] X-Stub-Connection=[$(header x-stub-connection "$ws")]"
check "W429: /ws/ reaches platform-api" "$([ "$(header x-stub-upstream "$ws")" = api ] && echo 0 || echo 1)" "$(head -1 <<<"$ws" | tr -d '\r')"
check "W429: /ws/ forwards Upgrade: websocket" "$([ "$(header x-stub-upgrade "$ws")" = websocket ] && echo 0 || echo 1)" "[$(header x-stub-upgrade "$ws")]"
check "W429: /ws/ forwards Connection: upgrade" "$([ "$(header x-stub-connection "$ws" | tr A-Z a-z)" = upgrade ] && echo 0 || echo 1)" "[$(header x-stub-connection "$ws")]"

# --- W426 -------------------------------------------------------------------
embed_h=$(curl -s -o /dev/null -D - "http://127.0.0.1:$P/webchat/embed/?tenantId=t1&hostOrigin=https%3A%2F%2Fshop.example.test")
sdk_h=$(curl -s -o /dev/null -D - "http://127.0.0.1:$P/webchat/v1/verbara-webchat.js")
root_h=$(curl -s -o /dev/null -D - "http://127.0.0.1:$P/")
embed_csp=$(header content-security-policy "$embed_h")
embed_xfo=$(header x-frame-options "$embed_h")
root_csp=$(header content-security-policy "$root_h")
echo "W426 /webchat/embed/: $(head -1 <<<"$embed_h" | tr -d '\r') CSP=[$embed_csp] X-Frame-Options=[$embed_xfo] CORP=[$(header cross-origin-resource-policy "$embed_h")]"
echo "W426 /webchat/v1/verbara-webchat.js: Content-Type=[$(header content-type "$sdk_h")] CORP=[$(header cross-origin-resource-policy "$sdk_h")] X-Content-Type-Options=[$(header x-content-type-options "$sdk_h")]"
echo "W426 /: CSP=[$root_csp] CORP=[$(header cross-origin-resource-policy "$root_h")]"
check "W426: embed page served" "$(grep -q ' 200' <<<"$(head -1 <<<"$embed_h")" && echo 0 || echo 1)" "$(head -1 <<<"$embed_h" | tr -d '\r')"
check "W426: embed CSP allows framing by any site" "$(grep -qE "(^|; *)frame-ancestors \*(;|$)" <<<"$embed_csp" && echo 0 || echo 1)" "[$embed_csp]"
check "W426: embed CSP still limits its connections to its own origin" "$(grep -q "connect-src 'self' wss:" <<<"$embed_csp" && echo 0 || echo 1)" "[$embed_csp]"
check "W426: embed sends no X-Frame-Options" "$([ -z "$embed_xfo" ] && echo 0 || echo 1)" "[$embed_xfo]"
check "W426: SDK served as JavaScript" "$(grep -qi 'javascript' <<<"$(header content-type "$sdk_h")" && echo 0 || echo 1)" "[$(header content-type "$sdk_h")]"
check "W426: SDK loadable from another origin (CORP cross-origin)" "$([ "$(header cross-origin-resource-policy "$sdk_h")" = cross-origin ] && echo 0 || echo 1)" "[$(header cross-origin-resource-policy "$sdk_h")]"
sdk_cc=$(header cache-control "$sdk_h")
check "W433: SDK cached briefly and revalidated, not immutable" "$(grep -q 'max-age=300' <<<"$sdk_cc" && grep -q must-revalidate <<<"$sdk_cc" && ! grep -q immutable <<<"$sdk_cc" && echo 0 || echo 1)" "[$sdk_cc]"
check "W426: the embed's frame-ancestors does not reach /" "$(grep -q 'frame-ancestors \*' <<<"$root_csp" && echo 1 || echo 0)" "[$root_csp]"
check "W426: the widget's CORP does not reach /" "$([ -z "$(header cross-origin-resource-policy "$root_h")" ] && echo 0 || echo 1)" "[$(header cross-origin-resource-policy "$root_h")]"

# --- KA ---------------------------------------------------------------------
# Five requests on one client connection, so one nginx worker serves them all
# (each worker keeps its own pool); without a pool every one of them reaches
# the stub on a new upstream connection, and $connection_requests stays 1.
ka_last() { # ka_last <method> <url>: the stub's headers on the last of 5 requests
  curl -s -D - -X "$1" -H 'Content-Type: text/plain;charset=UTF-8' \
    -o /dev/null "$2" -o /dev/null "$2" -o /dev/null "$2" -o /dev/null "$2" -o /dev/null "$2" \
    | awk '/^HTTP\// { buf = "" } { buf = buf $0 "\n" } END { printf "%s", buf }'
}
for target in "GET /api/v1/admin/users/stub-user-g8" "POST /hubs/platform/negotiate?negotiateVersion=1" "GET /health"; do
  ka=$(ka_last ${target%% *} "http://127.0.0.1:$P${target#* }")
  reqs=$(header x-stub-connection-requests "$ka")
  conn=$(header x-stub-connection "$ka")
  echo "KA ${target%%\?*} x5: upstream connection carried $reqs requests, upstream Connection=[$conn]"
  check "KA: ${target%%\?*} reuses a pooled upstream connection" "$([ "${reqs:-0}" -gt 1 ] && echo 0 || echo 1)" "$reqs requests on the connection"
  check "KA: ${target%%\?*} sends an empty Connection upstream" "$([ -z "$conn" ] && echo 0 || echo 1)" "[$conn]"
done
NOREALTIME=vweb-nort-$SUFFIX
docker run -d --name "$NOREALTIME" --network "$NET" -e VERBARA_REALTIME_UPSTREAM=vweb-absent-$SUFFIX:5030 \
  -p 127.0.0.1::80 "$IMAGE" >/dev/null
PN=$(port_of "$NOREALTIME")
wait_http "$NOREALTIME" "$PN"
nort_root=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PN/")
nort_hub=$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PN/hubs/platform/negotiate")
echo "KA no realtime service on the network: running=$(docker inspect -f '{{.State.Running}}' "$NOREALTIME") GET / -> $nort_root, POST /hubs/platform/negotiate -> $nort_hub"
check "KA: the image starts and serves the console with no realtime service" "$([ "$nort_root" = 200 ] && echo 0 || echo 1)" "GET / -> $nort_root"
check "KA: /hubs/ answers 502 while the realtime name does not resolve" "$([ "$nort_hub" = 502 ] && echo 0 || echo 1)" "$nort_hub"
docker rm -f "$NOREALTIME" >/dev/null 2>&1 || true

# --- NS ---------------------------------------------------------------------
# A resolv.conf with no nameserver, bind-mounted over the one Docker writes:
# nothing can look a name up after start-up, so a plain server whose name does
# not resolve would stop nginx from starting.
NORESOLV_DIR=$(mktemp -d)
printf 'options ndots:1\n' > "$NORESOLV_DIR/resolv.conf"
chmod 0755 "$NORESOLV_DIR"; chmod 0644 "$NORESOLV_DIR/resolv.conf"
STUB_IP=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" "$STUB")
NSWEB=vweb-ns-$SUFFIX
ns_case() { # ns_case <label> <expect: 502|realtime> <docker run args...>
  local label=$1 expect=$2; shift 2
  docker rm -f "$NSWEB" >/dev/null 2>&1 || true
  docker run -d --name "$NSWEB" --network "$NET" -p 127.0.0.1::80 "$@" "$IMAGE" >/dev/null
  local pn; pn=$(port_of "$NSWEB")
  wait_http "$NSWEB" "$pn"
  local running root hub rendered
  running=$(docker inspect -f '{{.State.Running}}' "$NSWEB" 2>/dev/null || echo missing)
  root=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$pn/" || true)
  hub=$(ka_last POST "http://127.0.0.1:$pn/hubs/platform/negotiate?negotiateVersion=1" || true)
  rendered=$(docker exec "$NSWEB" sh -c 'grep -o "server [^;]*" /var/run/verbara-realtime-upstream.conf' 2>/dev/null || true)
  echo "NS $label: running=$running rendered=[$rendered] GET / -> $root, POST /hubs/platform/negotiate x5 -> $(head -1 <<<"$hub" | tr -d '\r') X-Stub-Upstream=[$(header x-stub-upstream "$hub")] connection carried $(header x-stub-connection-requests "$hub") requests"
  check "NS: $label: the container stays up and serves the console" "$([ "$running" = true ] && [ "$root" = 200 ] && echo 0 || echo 1)" "running=$running GET / -> $root"
  if [ "$expect" = 502 ]; then
    check "NS: $label: /hubs/ answers 502" "$(grep -q ' 502' <<<"$(head -1 <<<"$hub")" && echo 0 || echo 1)" "$(head -1 <<<"$hub" | tr -d '\r')"
  else
    check "NS: $label: /hubs/ reaches realtime" "$([ "$(header x-stub-upstream "$hub")" = realtime ] && echo 0 || echo 1)" "$(head -1 <<<"$hub" | tr -d '\r')"
    check "NS: $label: /hubs/ reuses a pooled connection" "$([ "$(header x-stub-connection-requests "$hub")" -gt 1 ] 2>/dev/null && echo 0 || echo 1)" "$(header x-stub-connection-requests "$hub") requests"
  fi
  docker rm -f "$NSWEB" >/dev/null 2>&1 || true
}
# platform-api stays resolvable through /etc/hosts: its upstream is a plain
# server, looked up once at start-up, and this block is about realtime only.
NOR=(-v "$NORESOLV_DIR/resolv.conf:/etc/resolv.conf:ro" --add-host "platform-api:$STUB_IP")
ns_case "no nameserver, default realtime name" 502 "${NOR[@]}"
ns_case "no nameserver, Kubernetes-shaped" 502 "${NOR[@]}" -e KUBERNETES_SERVICE_HOST=10.96.0.1 --read-only \
  --tmpfs /var/cache/nginx:uid=101,gid=101 --tmpfs /var/run:uid=101,gid=101 --user 101:101 --cap-drop ALL
ns_case "no nameserver, name in /etc/hosts" realtime "${NOR[@]}" --add-host "vweb-rt-hosts:$STUB_IP" \
  -e VERBARA_REALTIME_UPSTREAM=vweb-rt-hosts:5030
ns_case "no nameserver, IPv4 address" realtime "${NOR[@]}" -e "VERBARA_REALTIME_UPSTREAM=$STUB_IP:5030"
ns_case "nameserver, name only in /etc/hosts" realtime --add-host "vweb-rt-hosts:$STUB_IP" \
  -e VERBARA_REALTIME_UPSTREAM=vweb-rt-hosts:5030

# --- CFA --------------------------------------------------------------------
for route in / /admin/users /webchat/demo.html; do
  h=$(curl -s -o /dev/null -D - "http://127.0.0.1:$P$route")
  csp=$(header content-security-policy "$h")
  xfo=$(header x-frame-options "$h")
  echo "CFA $route: CSP=[$csp] X-Frame-Options=[$xfo]"
  check "CFA: $route framed only by its own origin (frame-ancestors 'self')" "$(grep -q "frame-ancestors 'self'" <<<"$csp" && echo 0 || echo 1)" "[$csp]"
  check "CFA: $route sends X-Frame-Options SAMEORIGIN" "$([ "$(tr a-z A-Z <<<"$xfo")" = SAMEORIGIN ] && echo 0 || echo 1)" "[$xfo]"
done

# --- SR ---------------------------------------------------------------------
sr() { # sr <path>: "<status> <X-Stub-Upstream> <Content-Type>" for a raw GET
  local h; h=$(curl -s --path-as-is -o /dev/null -D - "http://127.0.0.1:$P$1")
  echo "$(head -1 <<<"$h" | awk '{print $2}') [$(header x-stub-upstream "$h")] [$(header content-type "$h")]"
}
for path in /api/v1/internal/x /api/internal/x /API/v1/internal/x /api/V1/Internal/hub-audit \
  /api/internal/agent-tenant/x /api/v1.0/csat/responses/email /api/v1/csat/responses/email \
  /api/v1/csat/responses/sms /api/v1/csat/responses/SMS //api//v1/internal/hub-audit \
  /api/v1/internal//../hub-audit /api/v1/x/%2e%2e/internal/hub-audit; do
  r=$(sr "$path")
  echo "SR $path -> $r"
  check "SR: $path answers 404 from the image" "$([ "$r" = "404 [] [text/html]" ] && echo 0 || echo 1)" "$r"
done
for path in /api/v1/csat/responses/webchat /api/v1/queues; do
  r=$(sr "$path")
  echo "SR control $path -> $r"
  check "SR: $path still reaches platform-api" "$([ "${r%% *}" = 200 ] && grep -q '\[api\]' <<<"$r" && echo 0 || echo 1)" "$r"
done
r=$(sr /API/v1/admin/users/x)
echo "SR control /API/v1/admin/users/x -> $r"
check "SR: /API/v1/admin/users/x still gets the console" "$([ "${r%% *}" = 200 ] && grep -q '^200 \[\] \[text/html' <<<"$r" && echo 0 || echo 1)" "$r"

# --- gateway path (optional) ------------------------------------------------
if [ -n "${GATEWAY_CONF:-}" ]; then
  docker run -d --name "$GW" --network "$NET" -p 127.0.0.1::80 \
    -v "$GATEWAY_CONF:/etc/nginx/conf.d/default.conf:ro" "$STUB_IMAGE" >/dev/null
  PG=$(port_of "$GW")
  wait_http "$GW" "$PG"
  negg=$(negotiate "$PG")
  idx=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PG/reset-password?token=$(rand)")
  echo "gateway POST /hubs/platform/negotiate: $(head -1 <<<"$negg" | tr -d '\r') X-Stub-Upstream=[$(header x-stub-upstream "$negg")]; GET /reset-password -> $idx"
  check "gateway: /hubs/ still goes straight to realtime" "$([ "$(header x-stub-upstream "$negg")" = realtime ] && echo 0 || echo 1)" "$(head -1 <<<"$negg" | tr -d '\r')"
  check "gateway: console route still served through the web image" "$([ "$idx" = 200 ] && echo 0 || echo 1)" "$idx"
fi

exit "$FAIL"
