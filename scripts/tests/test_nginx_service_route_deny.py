"""The web image keeps the Api's service routes inside, as Platform's gateway does.

The Api's `/internal` routes and its CSAT email and SMS reply routes are called by
other services, never by a browser. Platform's gateway (`docker/nginx-gateway.conf`)
answers them 404 with two rules, and the web image's nginx.conf carries the same two,
copied byte for byte:

- in the `server` block, before any location, an `if` that answers 404 to any raw
  path holding a dot segment (`/..`, `/%2e%2e`, ...). nginx resolves `//..` itself
  before choosing a location but passes the raw path to the Api, which resolves it
  differently, so without this rule `/api/v1/internal//../x` would miss the location
  below and still reach a service route;
- a case-insensitive regex location, the first regex location of the server and the
  location just before `location /api/`, that returns 404. Case-insensitive because
  the Api's routing ignores case and `location /api/` passes everything after the
  prefix through as sent.

The container side of the same property is the SR block of
scripts/web-image/check-nginx.sh. Stdlib unittest only.
"""
import os
import re
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.normpath(os.path.join(_HERE, os.pardir, os.pardir))
_CONF = os.path.join(_ROOT, "nginx.conf")

# Byte-identical to Platform's docker/nginx-gateway.conf (origin/main a53a1359).
DOT_SEGMENT_IF = 'if ($request_uri ~* "^[^?]*(/|%2f)(\\.|%2e){1,2}(/|%2f|\\?|$)") { return 404; }'
DENY_REGEX = "^/api/(v[^/]*/)?(internal|csat/responses/(email|sms))(/|$)"
DENY_LOCATION = "location ~* " + DENY_REGEX + " {"


def _server_lines():
    """The lines of the `server { listen 80; ... }` block, comments and blanks dropped."""
    with open(_CONF, encoding="utf-8") as f:
        raw = f.read().splitlines()
    lines = [ln.strip() for ln in raw]
    lines = [ln for ln in lines if ln and not ln.startswith("#")]
    start = lines.index("server {")
    depth, out = 0, []
    for ln in lines[start:]:
        out.append(ln)
        depth += ln.count("{") - ln.count("}")
        if depth == 0:
            break
    return out


def _top_level(lines):
    """(index, line) of the server block's own directives (depth 1 only)."""
    depth, out = 0, []
    for i, ln in enumerate(lines):
        if depth == 1:
            out.append((i, ln))
        depth += ln.count("{") - ln.count("}")
    return out


class ServiceRouteDenyTests(unittest.TestCase):
    def setUp(self):
        self.server = _server_lines()
        self.top = _top_level(self.server)
        self.locations = [(i, ln) for i, ln in self.top if ln.startswith("location ")]

    def test_dot_segment_if_ShouldSitInServerBlockBeforeAnyLocation_WhenConfRead(self):
        idx = [i for i, ln in self.top if ln == DOT_SEGMENT_IF]
        self.assertEqual(len(idx), 1, "the dot-segment `if` is missing from the server block or not byte-identical")
        self.assertLess(idx[0], self.locations[0][0], "the dot-segment `if` must come before the first location")

    def test_deny_location_ShouldBeByteIdenticalAndReturn404_WhenConfRead(self):
        idx = [i for i, ln in self.locations if ln == DENY_LOCATION]
        self.assertEqual(len(idx), 1, "the service-route location is missing or not byte-identical (case-insensitive ~*)")
        i = idx[0]
        self.assertEqual(self.server[i + 1 : i + 3], ["return 404;", "}"], "the service-route location must only return 404")

    def test_deny_location_ShouldBeFirstRegexAndJustBeforeApi_WhenConfRead(self):
        regex = [ln for _, ln in self.locations if ln.startswith("location ~")]
        self.assertTrue(regex, "no regex location in the server block")
        self.assertEqual(regex[0], DENY_LOCATION, "the service-route location must be the first regex location")
        names = [ln for _, ln in self.locations]
        api = names.index("location /api/ {")
        self.assertGreater(api, 0)
        self.assertEqual(names[api - 1], DENY_LOCATION, "the service-route location must sit just before location /api/")

    def test_deny_regex_ShouldMatchServiceRoutesOnly_WhenMatchedCaseInsensitively(self):
        rx = re.compile(DENY_REGEX, re.IGNORECASE)
        for path in [
            "/api/v1/internal/hub-audit",
            "/api/internal/agent-tenant/x",
            "/API/v1/internal/x",
            "/api/V1/Internal/hub-audit",
            "/api/v1.0/csat/responses/email",
            "/api/v1/csat/responses/sms",
            "/api/v1/csat/responses/SMS",
            "/api/v1/internal",
        ]:
            self.assertIsNotNone(rx.search(path), path)
        for path in [
            "/api/v1/csat/responses/webchat",
            "/api/v1/queues",
            "/api/v1/admin/users/x",
            "/api/v1/internals",
            "/api/v1/admin/internal",
        ]:
            self.assertIsNone(rx.search(path), path)

    def test_dot_segment_pattern_ShouldMatchDotSegmentsOnly_WhenMatchedCaseInsensitively(self):
        pattern = re.search(r'"(.*)"', DOT_SEGMENT_IF).group(1)
        rx = re.compile(pattern, re.IGNORECASE)
        for uri in [
            "/api/v1/internal//../hub-audit",
            "/api/v1/x/%2e%2e/internal/hub-audit",
            "/api/v1/x/%2E%2E/internal",
            "/a/./b",
            "/a/..",
            "/a/..?x=1",
            "/a%2f..%2fb",
        ]:
            self.assertIsNotNone(rx.search(uri), uri)
        for uri in [
            "/",
            "/api/v1/queues",
            "/.well-known/x",
            "/assets/index-abc.js",
            "/webchat/embed/?next=/../x",
        ]:
            self.assertIsNone(rx.search(uri), uri)


if __name__ == "__main__":
    unittest.main()
