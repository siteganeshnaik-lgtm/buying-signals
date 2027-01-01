import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publish


class T(unittest.TestCase):
    def test_team_hash(self):
        # The browser must work out the same value, so changing the salt or the rounds locks everyone out.
        self.assertEqual(
            publish.team_hash("a long test password"),
            "4cdc334b40427baeddb62f661e67bc3bd4fea4e01a75cfec0217817e20b225bc",
        )

    def test_send_retries(self):
        calls, real = [], publish.post

        def flaky(body, key):
            calls.append(1)
            if len(calls) < 3:
                raise OSError("not live yet")
            return {"ok": True}

        publish.post = flaky
        try:
            self.assertEqual(publish.send(b"{}", "k", waits=(0, 0, 0)), {"ok": True})
            self.assertEqual(len(calls), 3)
        finally:
            publish.post = real


if __name__ == "__main__":
    unittest.main()
