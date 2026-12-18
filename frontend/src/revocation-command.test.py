import importlib.util
import json
import os
import pathlib
import unittest
import urllib.error
import urllib.request

SCRIPT = pathlib.Path(__file__).with_name("revocation-command.py")
SPEC = importlib.util.spec_from_file_location("revocation_command", SCRIPT)
COMMAND = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(COMMAND)


class Response:
    status = 200

    def __init__(self, body):
        self.body = body

    def read(self, limit):
        return self.body[:limit]


class Opener:
    def __init__(self, response=None, error=None):
        self.response, self.error, self.request, self.timeout = response, error, None, None

    def open(self, request, timeout):
        self.request, self.timeout = request, timeout
        if self.error:
            raise self.error
        return self.response


class RevocationCommandTests(unittest.TestCase):
    def setUp(self):
        self.previous = dict(os.environ)
        os.environ.update({
            "CLOUDFLARE_ACCOUNT_ID": "0123456789abcdef0123456789abcdef",
            "CLOUDFLARE_TOKEN_ID": "abcdef0123456789abcdef0123456789",
            "CLOUDFLARE_API_TOKEN": "oauth-secret",
        })

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self.previous)

    def test_exact_delete_and_matching_success(self):
        token_id = os.environ["CLOUDFLARE_TOKEN_ID"]
        opener = Opener(Response(json.dumps({"success": True, "result": {"id": token_id}}).encode()))
        self.assertTrue(COMMAND.revoke(opener))
        self.assertEqual(opener.request.method, "DELETE")
        self.assertEqual(opener.request.full_url, "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/tokens/abcdef0123456789abcdef0123456789")
        self.assertEqual(opener.request.get_header("Authorization"), "Bearer oauth-secret")
        self.assertEqual(opener.timeout, 20)
        self.assertNotIn("oauth-secret", repr(opener.request.data))

    def test_mismatched_or_unsuccessful_responses_fail_without_returning_body(self):
        for value in ({"success": False, "result": {"id": os.environ["CLOUDFLARE_TOKEN_ID"]}}, {"success": True, "result": {"id": "different"}}, {}):
            with self.subTest(value=value):
                opener = Opener(Response(json.dumps(value).encode()))
                with self.assertRaisesRegex(RuntimeError, "not confirmed") as error:
                    COMMAND.revoke(opener)
                self.assertNotIn("oauth-secret", str(error.exception))

    def test_http_and_transport_failures_are_content_free(self):
        for status in (401, 403, 404, 429, 500, 503):
            error = urllib.error.HTTPError("https://api.cloudflare.com", status, "oauth-secret denied", {}, None)
            with self.subTest(error=error):
                with self.assertRaisesRegex(RuntimeError, "not confirmed") as caught:
                    COMMAND.revoke(Opener(error=error))
                self.assertNotIn("oauth-secret", str(caught.exception))
        with self.assertRaisesRegex(RuntimeError, "not confirmed") as caught:
            COMMAND.revoke(Opener(error=OSError("oauth-secret transport failure")))
        self.assertNotIn("oauth-secret", str(caught.exception))

    def test_malformed_and_oversized_response_bodies_fail_without_output(self):
        for body in (b"not-json", b"{" + b" " * 65536 + b"}"):
            with self.subTest(length=len(body)):
                with self.assertRaisesRegex(RuntimeError, "not confirmed"):
                    COMMAND.revoke(Opener(Response(body)))

    def test_redirects_are_disabled_and_invalid_ids_are_rejected(self):
        handler = COMMAND.NoRedirect()
        self.assertIsNone(handler.redirect_request(None, None, 302, "redirect", {}, "https://evil.example"))
        os.environ["CLOUDFLARE_ACCOUNT_ID"] = "../bad"
        with self.assertRaisesRegex(RuntimeError, "Invalid target"):
            COMMAND.revoke(Opener())


if __name__ == "__main__":
    unittest.main()
