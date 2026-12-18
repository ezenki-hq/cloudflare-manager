#!/usr/bin/env python3
"""Delete one account-owned Cloudflare API token without exposing its secret."""
import json
import os
import sys
import urllib.error
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def revoke(opener=None):
    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
    token_id = os.environ.get("CLOUDFLARE_TOKEN_ID", "")
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    if not (len(account_id) == 32 and all(c in "0123456789abcdefABCDEF" for c in account_id)):
        raise RuntimeError("Invalid target")
    if not (len(token_id) == 32 and all(c in "0123456789abcdefABCDEF" for c in token_id)):
        raise RuntimeError("Invalid target")
    if not token:
        raise RuntimeError("Missing authorization")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/tokens/{token_id}"
    request = urllib.request.Request(url, method="DELETE", headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})
    client = opener or urllib.request.build_opener(NoRedirect())
    try:
        response = client.open(request, timeout=20)
        status = response.status
        body = response.read(65537)
    except urllib.error.HTTPError as error:
        raise RuntimeError("Cloudflare token revocation was not confirmed") from None
    except Exception:
        raise RuntimeError("Cloudflare token revocation was not confirmed") from None
    if status != 200 or len(body) > 65536:
        raise RuntimeError("Cloudflare token revocation was not confirmed")
    try:
        result = json.loads(body.decode("utf-8"))
    except Exception:
        raise RuntimeError("Cloudflare token revocation was not confirmed") from None
    if not isinstance(result, dict) or result.get("success") is not True or not isinstance(result.get("result"), dict) or result["result"].get("id") != token_id:
        raise RuntimeError("Cloudflare token revocation was not confirmed")
    return True


if __name__ == "__main__":
    try:
        revoke()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    sys.exit(0)
