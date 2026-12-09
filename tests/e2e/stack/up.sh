#!/usr/bin/env bash
# Brings up the stack the Playwright suite runs against and seeds it, the way the Playwright E2E
# workflow does (.github/workflows/playwright.yml). Locally:
#
#   PLATFORM_DIR=<Verbara.Platform checkout at PLATFORM_VERSION> PLATFORM_VERSION=v2.44.0 \
#     bash tests/e2e/stack/up.sh
#   E2E_FULL_STACK=true E2E_LIVE_VOICE_CALLS=false E2E_STACK_LICENSED=false npm run e2e
#   (E2E_STACK_LICENSED=true when E2E_LICENSE_FILE was set)
#   docker compose -p "${COMPOSE_PROJECT_NAME:-verbara-e2e}" down -v --remove-orphans
#
# The stack is Verbara.Platform's docker/docker-compose.full.yml with docker-compose.e2e.yml on top:
# the published Platform images, and `web` built from WEB_DIR (default: this checkout). The seed
# follows Platform's docker/demo/demo-reset.sh steps 6 to 9.5, against full.yml's `verbara` database:
# the `platform` host tenant and the `demo` customer with their admins, a supervisor, six agents, two
# queues, a bot, WebChat, teams, contacts, canned responses, dispositions, a report, a webhook, a
# survey, an article, a rate card and quotas, then the demo SQL (Asterisk realtime rows and 24 h of
# history). The credentials are the ones tests/e2e/helpers/credentials.ts signs in with.
#
# E2E_LICENSE_FILE (optional) names a Pro licence for the Api (docker-compose.license.yml). Without
# one the stack runs unlicensed, and the specs that need a licence skip with that reason.
set -euo pipefail

: "${PLATFORM_DIR:?PLATFORM_DIR is required - a Verbara.Platform checkout at PLATFORM_VERSION}"
: "${PLATFORM_VERSION:?PLATFORM_VERSION is required, e.g. v2.44.0}"
WEB_DIR="${WEB_DIR:-$(cd "$(dirname "$0")/../../.." && pwd)}"
export PLATFORM_VERSION WEB_DIR
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-verbara-e2e}"
export COMPOSE_FILE="$PLATFORM_DIR/docker/docker-compose.full.yml:$WEB_DIR/tests/e2e/stack/docker-compose.e2e.yml"
# A Pro licence, when one is given: the licence-gated specs run instead of skipping.
if [ -n "${E2E_LICENSE_FILE:-}" ]; then
    COMPOSE_FILE="$COMPOSE_FILE:$WEB_DIR/tests/e2e/stack/docker-compose.license.yml"
    E2E_STACK_LICENSED=true
else
    E2E_STACK_LICENSED=false
fi
# The workflow's later steps (the suite, the logs, the teardown) read the same stack.
if [ -n "${GITHUB_ENV:-}" ]; then
    {
        echo "COMPOSE_FILE=$COMPOSE_FILE"
        echo "E2E_STACK_LICENSED=$E2E_STACK_LICENSED"
        # Nothing in this stack places a voice call: the specs that listen to one skip.
        echo "E2E_LIVE_VOICE_CALLS=false"
    } >> "$GITHUB_ENV"
fi
# full.yml refuses to start without a service key, and the Api refuses a short or shipped one.
if [ -z "${SERVICE_KEY:-}" ]; then
    SERVICE_KEY="$(openssl rand -hex 32)"
fi
export SERVICE_KEY

API_BASE="${BACKEND_URL:-http://localhost:5000}"
API_BASE="${API_BASE%/}"
SQL_DIR="$PLATFORM_DIR/docker/demo/sql"

echo "[1/5] Pulling the Platform $PLATFORM_VERSION images..."
docker compose pull --quiet platform-api realtime renderer mail postgres redis nginx-gateway

echo "[2/5] Building asterisk and web, starting the stack..."
docker compose up -d --build --wait --wait-timeout 600

echo "[3/5] Setup: platform host tenant + demo customer..."
setup_body='{
  "email": "platform@admin.local",
  "password": "PlatformAdmin2026!",
  "displayName": "Platform Admin",
  "platformName": "Verbara Platform",
  "customerTenantId": "demo",
  "customerName": "Demo Contact Center",
  "customerAdminEmail": "admin@demo.local",
  "customerAdminPassword": "DemoAdmin2026!",
  "customerAdminDisplayName": "Demo Admin"
}'
MGMT_KEY="$(curl -fsS -X POST "$API_BASE/api/v1/setup" -H 'Content-Type: application/json' -d "$setup_body" \
    | python3 -c 'import sys, json; print(json.load(sys.stdin).get("managementApiKey", ""))')"
if [ -z "$MGMT_KEY" ]; then
    echo "  setup returned no management key" >&2
    exit 1
fi
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$MGMT_KEY"; fi

CT='Content-Type: application/json'
MGMT_AUTH="Authorization: Bearer $MGMT_KEY"
# Plans: platform=Enterprise, demo=Pro, so the feature-gated surfaces answer.
curl -fsS -X PUT "$API_BASE/api/v1/management/tenants/platform/settings" -H "$CT" -H "$MGMT_AUTH" \
    -d '{"plan":"Enterprise"}' > /dev/null
curl -fsS -X PUT "$API_BASE/api/v1/management/tenants/demo/settings" -H "$CT" -H "$MGMT_AUTH" \
    -d '{"plan":"Pro"}' > /dev/null

echo "[4/5] Seeding through the API..."
PLATFORM_JWT="$(curl -fsS -X POST "$API_BASE/api/v1/auth/login" -H "$CT" \
    -d '{"tenantId":"platform","email":"platform@admin.local","password":"PlatformAdmin2026!"}' \
    | python3 -c 'import sys, json; print(json.load(sys.stdin).get("accessToken", ""))')"
if [ -z "$PLATFORM_JWT" ]; then
    echo "  platform admin sign-in returned no token" >&2
    exit 1
fi
AUTH="Authorization: Bearer $PLATFORM_JWT"

# post <tenant> <path> <json>: fails the run on an error, as demo-reset.sh does for queues and bots.
# soft <tenant> <path> <json>: logs an error and goes on, as demo-reset.sh does for the rest.
post() {
    curl -fsS -X POST "$API_BASE$2" -H "$CT" -H "$AUTH" -H "X-Tenant-Id: $1" -d "$3" > /dev/null
}
soft() {
    local out code
    out="$(mktemp)"
    code="$(curl -sS -o "$out" -w '%{http_code}' -X "${4:-POST}" "$API_BASE$2" -H "$CT" -H "${5:-$AUTH}" -H "X-Tenant-Id: $1" -d "$3")"
    case "$code" in
        2??) ;;
        *) echo "  seed: ${4:-POST} $2 ($1) answered $code, going on: $(head -c 300 "$out")" ;;
    esac
    rm -f "$out"
}

# demo-reset.sh also gives the platform tenant an agent, a queue and a bot; the Api answers 409 to each
# (a Platform tenant holds no operational resources, Platform ADR-0027), so this seed leaves them out.

# Demo tenant. The setup call above already created admin@demo.local.
soft demo /api/v1/admin/users '{"email":"supervisor@demo.local","displayName":"Demo Supervisor","role":"Supervisor","password":"DemoSupervisor2026!"}'
# The Api assigns user ids (the userId demo-reset.sh sends is ignored), so each agent is created
# for the id its user came back with.
for agent in \
    'maria.garcia@demo.local|Maria Garcia|demo-agent-maria|2001|demo2001|sales' \
    'carlos.lopez@demo.local|Carlos Lopez|demo-agent-carlos|2002|demo2002|sales' \
    'ana.martinez@demo.local|Ana Martinez|demo-agent-ana|2003|demo2003|sales' \
    'pedro.ruiz@demo.local|Pedro Ruiz|demo-agent-pedro|3001|demo3001|support' \
    'lucia.fernandez@demo.local|Lucia Fernandez|demo-agent-lucia|3002|demo3002|support' \
    'demo.agent@demo.local|Demo Agent|demo-agent-demo|3003|demo3003|support'
do
    IFS='|' read -r email name aid ext sippwd skill <<< "$agent"
    uid="$(curl -fsS -X POST "$API_BASE/api/v1/admin/users" -H "$CT" -H "$AUTH" -H "X-Tenant-Id: demo" \
        -d "{\"email\":\"$email\",\"displayName\":\"$name\",\"role\":\"Agent\",\"password\":\"DemoAgent2026!\"}" \
        | python3 -c 'import sys, json; print(json.load(sys.stdin)["id"])')"
    post demo /api/v1/admin/agents "{\"agentId\":\"$aid\",\"userId\":\"$uid\",\"displayName\":\"$name\",\"extension\":\"$ext\",\"sipPassword\":\"$sippwd\",\"skills\":[\"$skill\"]}"
done
post demo /api/v1/admin/queues '{"name":"Sales","isActive":true}'
post demo /api/v1/admin/queues '{"name":"Support","isActive":true}'
post demo /api/v1/admin/bots '{"name":"Demo Bot","confidenceThreshold":0.7,"maxTurns":20,"isActive":true}'
soft demo /api/v1/admin/channels/webchat '{"isActive":true,"credentials":{}}' PUT
soft demo /api/v1/admin/teams '{"name":"Sales Team"}'
soft demo /api/v1/admin/teams '{"name":"Support Team"}'
for contact in \
    'Juan|Perez|Acme Corp|enterprise|es' \
    'Laura|Gomez|TechStart|startup|es' \
    'Roberto|Silva|GlobalTrade|enterprise|pt' \
    'Carmen|Torres|MediSalud|healthcare|es' \
    'Miguel|Diaz|EduPlus|education|es'
do
    IFS='|' read -r fn ln company segment lang <<< "$contact"
    soft demo /api/v1/contacts "{\"firstName\":\"$fn\",\"lastName\":\"$ln\",\"company\":\"$company\",\"segment\":\"$segment\",\"preferredLanguage\":\"$lang\"}"
done
soft demo /api/v1/admin/canned-responses '{"shortcut":"/saludo","title":"Saludo inicial","body":"Gracias por comunicarse con nosotros. En que puedo ayudarle?","category":"general"}'
soft demo /api/v1/admin/canned-responses '{"shortcut":"/espera","title":"Solicitar espera","body":"Un momento mientras verifico la informacion. Podria esperar?","category":"general"}'
soft demo /api/v1/admin/canned-responses '{"shortcut":"/transfer","title":"Transferencia","body":"Voy a transferirlo con un especialista. Un momento por favor.","category":"general"}'
soft demo /api/v1/admin/canned-responses '{"shortcut":"/cierre","title":"Cierre","body":"Hay algo mas en que pueda ayudarle? Gracias por contactarnos.","category":"general"}'
soft demo /api/v1/admin/canned-responses '{"shortcut":"/escalar","title":"Escalacion","body":"Voy a escalar su caso a un supervisor para una mejor solucion.","category":"support"}'
# demo-reset.sh's tenant-wide dispositions are left out: dispositions belong to a campaign now
# (POST /campaigns/{id}/dispositions), and /admin/dispositions answers 404.
soft demo /api/v1/admin/reports '{"name":"Daily Queue Summary","reportType":"queue_analytics","schedule":"0 8 * * *","recipients":"admin@demo.local","format":"pdf","isActive":true}'
soft demo /api/v1/webhooks/subscriptions '{"name":"Demo Events","endpointUrl":"https://webhook.example.com/demo","eventTypes":["conversation.assigned","conversation.message","agent.state_changed"]}'
soft demo /api/v1/admin/surveys '{"name":"Satisfaccion del cliente","type":"Csat","questions":[{"text":"Como calificaria el servicio recibido?","type":"Scale"}],"isActive":true}'
soft demo /api/v1/admin/articles '{"title":"Horarios de atencion","content":"Nuestro horario es de lunes a viernes 8:00-18:00. Sabados 9:00-13:00.","tags":["horarios","general"],"isPublished":true,"language":"es"}'

# Billing, through the management key. demo-reset.sh's rate card names usage types the Api does not
# have (Message, ActiveAgent) and gets 400; WebChatSession and AgentLoginHour stand in for them here.
soft platform '/api/v1/management/rate-cards?tenantId=demo' \
    '{"name":"Standard 2026","currency":"USD","effectiveFrom":"2026-01-01T00:00:00Z","effectiveTo":null,"isDefault":true,"rates":[{"usageType":"VoiceInbound","unitPrice":0.02,"includedQuantity":1000,"tiers":null},{"usageType":"VoiceOutbound","unitPrice":0.03,"includedQuantity":500,"tiers":null},{"usageType":"WebChatSession","unitPrice":0.005,"includedQuantity":5000,"tiers":null},{"usageType":"AgentLoginHour","unitPrice":0.25,"includedQuantity":160,"tiers":null}]}' \
    POST "$MGMT_AUTH"
soft platform /api/v1/management/tenants/demo/quota \
    '{"maxConcurrentChannels":20,"maxActiveCampaigns":5,"maxMonthlyVoiceMinutes":10000,"maxMonthlyMessages":50000,"maxStorageBytes":5368709120,"maxActiveAgents":10}' \
    PUT "$MGMT_AUTH"

echo "[5/5] Loading the demo SQL (Asterisk realtime rows, 24 h of history)..."
for f in 010_demo_asterisk_seed.sql 020_demo_historical_data.sql; do
    docker compose exec -T postgres psql -U platform -d verbara -v ON_ERROR_STOP=1 -q < "$SQL_DIR/$f"
done

# The check the specs depend on first: the demo admin signs in.
curl -fsS -X POST "$API_BASE/api/v1/auth/login" -H "$CT" \
    -d '{"tenantId":"demo","email":"admin@demo.local","password":"DemoAdmin2026!"}' | grep -q accessToken
echo "Stack ready: console http://localhost, API $API_BASE, Pro licence: $E2E_STACK_LICENSED"
