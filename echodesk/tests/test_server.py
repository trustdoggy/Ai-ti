import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

from echo_desk.server import AppState, make_server


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self._env = {k: os.environ.get(k) for k in ("ECHODESK_MEKO_MODE", "ECHODESK_DB", "ECHODESK_STORE_DB")}
        os.environ["ECHODESK_MEKO_MODE"] = "local"
        os.environ["ECHODESK_DB"] = os.path.join(self.tmp.name, "meko.sqlite3")
        os.environ["ECHODESK_STORE_DB"] = os.path.join(self.tmp.name, "app.sqlite3")
        self.server = make_server("127.0.0.1", 0, AppState())
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()

    def _call(self, path, method="GET", body=None):
        url = f"http://127.0.0.1:{self.port}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"} if body is not None else {})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, raw
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read().decode("utf-8")

    def _json(self, path, method="GET", body=None):
        status, raw = self._call(path, method, body)
        return status, json.loads(raw)

    def test_index_page(self):
        status, raw = self._call("/")
        self.assertEqual(status, 200)
        self.assertIn("EchoDesk", raw)
        self.assertIn("/api/state", raw)

    def test_full_human_in_the_loop_flow_over_api(self):
        status, state = self._json("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(state["summary"]["tickets"], 48)
        self.assertEqual(state["meta"]["meko_mode"], "local")
        self.assertEqual(state["summary"]["open"], 48)

        # 1) handle first-time ticket -> pending review
        status, res = self._json("/api/tickets/T-1001/handle", "POST", {})
        self.assertEqual(status, 200)
        self.assertFalse(res["outcome"]["resolved"])
        self.assertEqual(len(res["pending_reviews"]), 1)
        status, state = self._json("/api/state")
        pending = [r for r in state["reviews"] if r["status"] == "pending"]
        self.assertEqual(len(pending), 1)
        rid = pending[0]["review_id"]
        self.assertTrue(pending[0]["l2_reference"]["steps"])
        self.assertIn("triage", [e["action"] for e in state["traces"]["T-1001"]])

        # 2) approve -> learning promoted, ticket resolved
        status, dec = self._json(f"/api/reviews/{rid}/decide", "POST", {"decision": "approve", "decided_by": "Test human", "steps": pending[0]["l2_reference"]["steps"], "note": "ok"})
        self.assertEqual(status, 200)
        self.assertTrue(dec["outcome"]["resolved"])
        status, state = self._json("/api/state")
        self.assertEqual(state["summary"]["learnings"], 1)
        self.assertEqual(state["summary"]["resolved"], 1)
        t1 = [t for t in state["tickets"] if t["id"] == "T-1001"][0]
        self.assertEqual(t1["status"], "resolved")
        self.assertIn("approved fix", t1["resolution"])

        # 3) repeat ticket -> reused
        status, res = self._json("/api/tickets/T-1013/handle", "POST", {})
        self.assertEqual(status, 200)
        self.assertTrue(res["outcome"]["reused"])
        self.assertTrue(res["outcome"]["resolved"])
        self.assertEqual(res["outcome"]["escalations"], 0)

        # 4) handling a resolved ticket is a no-op
        status, res = self._json("/api/tickets/T-1013/handle", "POST", {})
        self.assertEqual(status, 200)
        self.assertTrue(res["skipped"])

        # 5) reset clears everything
        status, res = self._json("/api/reset", "POST", {})
        self.assertEqual(status, 200)
        self.assertEqual(res["state"]["summary"]["learnings"], 0)
        self.assertEqual(res["state"]["summary"]["resolved"], 0)

    def test_errors(self):
        status, res = self._json("/api/tickets/T-9999/handle", "POST", {})
        self.assertEqual(status, 404)
        status, res = self._json("/api/reviews/nope/decide", "POST", {"decision": "approve"})
        self.assertEqual(status, 404)
        status, res = self._json("/api/nope")
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
