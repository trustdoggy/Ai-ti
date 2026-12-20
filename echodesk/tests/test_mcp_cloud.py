import unittest

from echo_desk.agents import EchoDeskPipeline, ScriptedReviewer
from echo_desk.kb import all_kb_documents
from echo_desk.llm import DeterministicReasoner
from echo_desk.meko.base import MekoQuotaError, MekoToolError
from echo_desk.meko.cloud import CloudMekoClient, _parse_sse
from echo_desk.store import SQLiteStore
from echo_desk.tickets import generate_tickets

from tests.fake_mcp import FakeMekoState, start_fake_mcp


class CloudClientTest(unittest.TestCase):
    def setUp(self):
        self.state = FakeMekoState()
        for name, text in all_kb_documents():
            self.state.upload_content(name, text)
        self.server, self.state = start_fake_mcp(self.state)
        self.port = self.server.server_address[1]
        self.client = CloudMekoClient(api_key="mko_tkn_test", mcp_url=f"http://127.0.0.1:{self.port}/mcp")
        self.addCleanup(self.server.shutdown)
        self.addCleanup(self.server.server_close)

    def test_sse_parser(self):
        body = 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n'
        msgs = _parse_sse(body)
        self.assertEqual(msgs[0]["result"]["ok"], True)

    def test_requires_api_key(self):
        with self.assertRaises(Exception):
            CloudMekoClient(api_key="")

    def test_initialize_headers_and_session(self):
        health = self.client.health()
        self.assertTrue(health["ok"], health)
        first = self.state.headers_seen[0]
        self.assertEqual(first.get("authorization"), "Bearer mko_tkn_test")
        self.assertTrue(first.get("user-agent"))
        # Session id returned by initialize is sent on later calls.
        self.assertEqual(self.client._session_id, "sess-fake-001")
        self.assertTrue(any(h.get("mcp-session-id") == "sess-fake-001" for h in self.state.headers_seen[1:]))

    def test_tool_arguments_and_error_handling(self):
        search = self.client.context_search("EU 3DS timeout", "dp_fake_cloud", agent_id="triage-agent", limit=4)
        self.assertIn("memory", search)
        self.assertTrue(self.state.calls[-1][1]["datapack_id"] == "dp_fake_cloud")
        with self.assertRaises(MekoToolError):
            self.client.context_search("__error__", "dp_fake_cloud")
        with self.assertRaises(MekoQuotaError) as ctx:
            self.client.context_search("__quota__", "dp_fake_cloud")
        self.assertEqual(ctx.exception.metric_name, "context_searches")

    def test_pipeline_runs_fully_on_cloud_client(self):
        pipeline = EchoDeskPipeline.bootstrap(self.client, SQLiteStore(":memory:"), DeterministicReasoner())
        tickets = {t.id: t for t in generate_tickets()}
        reviewer = ScriptedReviewer()
        first = pipeline.handle_ticket(tickets["T-1001"], reviewer=reviewer)
        self.assertTrue(first.resolved)
        self.assertFalse(first.reused)
        self.assertGreater(len(self.state.memories), 0)
        promoted = [m for m in self.state.memories.values() if m["promoted"]]
        self.assertEqual(len(promoted), 1)
        self.assertEqual(promoted[0]["metadata"]["kind"], "learning")
        # conversation turns with reasoning/plan reached Meko, and token usage was tracked
        self.assertTrue(any(m["reasoning"] for m in self.state.messages))
        self.assertTrue(any(m["plan"] for m in self.state.messages))
        self.assertGreaterEqual(len(self.state.token_usage), 3)

        repeat = pipeline.handle_ticket(tickets["T-1013"], reviewer=reviewer)
        self.assertTrue(repeat.reused)
        self.assertTrue(repeat.resolved)
        self.assertEqual(repeat.escalations, 0)
        self.assertGreaterEqual(repeat.quality, 0.8)
        verify_events = [e for e in first.events if e.action == "verify_gap"]
        self.assertTrue(verify_events)
        self.assertEqual(verify_events[0].details["verify"]["outcome"], "improved")


if __name__ == "__main__":
    unittest.main()
