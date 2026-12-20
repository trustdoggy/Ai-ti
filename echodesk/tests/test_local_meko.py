import unittest

from echo_desk.meko import LocalMeko, band_for, relevance
from echo_desk.meko.base import normalize_context


class LocalMekoTest(unittest.TestCase):
    def setUp(self):
        self.meko = LocalMeko(":memory:")
        self.dp = self.meko.datapack_create("support-agents", "test")["datapack_id"]

    def tearDown(self):
        self.meko.close()

    def test_datapack_create_is_idempotent_and_describable(self):
        again = self.meko.datapack_create("support-agents")
        self.assertEqual(again["datapack_id"], self.dp)
        self.assertFalse(again["created"])
        named = self.meko.datapack_create("other", "second")
        self.assertTrue(named["created"])
        listed = self.meko.datapack_list()
        self.assertEqual(len(listed["datapacks"]), 2)
        desc = self.meko.datapack_describe(self.dp)
        self.assertEqual(desc["name"], "support-agents")
        self.assertEqual(desc["memory_count"], 0)

    def test_knowledgebase_upload_and_search(self):
        doc = "# Payments\n\nEU checkout fails with 3-D Secure timeout. Check error E-3DS-01 in the gateway log.\n\n## L1 runbook\n1. Check the gateway log.\n2. Escalate to Billing Ops.\n"
        res = self.meko.knowledgebase_upload_document("kb_3ds.md", doc.encode("utf-8"), self.dp)
        self.assertEqual(res["state"], "completed")
        hits = self.meko.knowledgebase_search("EU checkout 3DS timeout", self.dp)["results"]
        self.assertGreaterEqual(len(hits), 1)
        self.assertEqual(hits[0]["filename"], "kb_3ds.md")
        self.assertGreater(hits[0]["score"], 0.5)
        status = self.meko.knowledgebase_document_status(res["document_id"], self.dp)
        self.assertEqual(status["state"], "completed")

    def test_memory_visibility_and_promotion(self):
        added = self.meko.memory_add(
            text="[Learning] EU checkout fails with 3DS timeout. Approved fix: enable SCA retry.",
            datapack_id=self.dp,
            agent_id="escalation-agent",
            metadata={"kind": "learning", "status": "approved", "aliases": ["3DS timeout"]},
        )
        mid = added["memory_id"]
        # Private memory: visible to the writer, not to another agent.
        own = self.meko.memory_search("EU 3DS timeout", self.dp, agent_id="escalation-agent")["results"]
        other = self.meko.memory_search("EU 3DS timeout", self.dp, agent_id="triage-agent")["results"]
        self.assertEqual([h["memory_id"] for h in own], [mid])
        self.assertEqual(other, [])
        with self.assertRaises(Exception):
            self.meko.memory_get_by_id(mid, self.dp, agent_id="triage-agent")
        # Promote -> shared collective memory visible to every agent.
        promoted = self.meko.memory_promote([mid], self.dp, agent_id="escalation-agent")
        self.assertEqual(promoted["count"], 1)
        other = self.meko.memory_search("EU 3DS timeout", self.dp, agent_id="triage-agent")["results"]
        self.assertEqual([h["memory_id"] for h in other], [mid])
        self.assertTrue(other[0]["promoted"])
        rec = self.meko.memory_get_by_id(mid, self.dp, agent_id="triage-agent")
        self.assertTrue(rec["promoted"])

    def test_context_search_buckets_and_log(self):
        self.meko.memory_add("3DS timeout EU card payment failed", self.dp, agent_id="triage-agent")
        self.meko.knowledgebase_upload_document("kb.md", b"EU payment 3-D Secure runbook", self.dp)
        raw = self.meko.context_search("EU 3DS timeout", self.dp, agent_id="triage-agent")
        ctx = normalize_context(raw, query="EU 3DS timeout")
        self.assertTrue(ctx.log_id.startswith("log_"))
        self.assertGreaterEqual(ctx.memory_score, 0.5)
        self.assertIn(ctx.band, ("high", "mid", "low"))
        self.assertGreaterEqual(len(ctx.memory), 1)
        self.assertGreaterEqual(len(ctx.knowledge_base), 1)
        parsed = raw["match_quality"]
        self.assertAlmostEqual(parsed["score"], max(h["score"] for h in raw["memory"]["results"] + raw["knowledge_base"]["results"]), places=2)

    def test_conversations_and_token_usage(self):
        c1 = self.meko.conversation_create("triage-agent", "T-1:triage", self.dp, title="triage T-1")
        c2 = self.meko.conversation_create("triage-agent", "T-1:triage", self.dp, title="triage T-1")
        self.assertEqual(c1["conversation_id"], c2["conversation_id"])
        self.assertTrue(c2["reused"])
        m1 = self.meko.conversation_add_message(c1["conversation_id"], self.dp, "in", "out", agent_id="triage-agent", reasoning="because", plan=["classify"], seed="s1")
        m2 = self.meko.conversation_add_message(c1["conversation_id"], self.dp, "in", "out", agent_id="triage-agent", seed="s1")
        self.assertEqual(m1["message_id"], m2["message_id"])
        self.assertTrue(m2["reused"])
        got = self.meko.conversation_get(c1["conversation_id"], self.dp)
        self.assertEqual(len(got["messages"]), 1)
        self.assertEqual(got["messages"][0]["reasoning"], "because")
        self.assertEqual(got["messages"][0]["plan"], ["classify"])
        self.meko.track_token_usage(c1["conversation_id"], self.dp, 10, 5, 15, model="m", name="triage")
        self.assertEqual(self.meko.datapack_describe(self.dp)["token_usage_events"], 1)

    def test_artifacts_are_content_addressed(self):
        a = self.meko.artifact_put("report.md", b"# Report\n", "text/markdown", self.dp)
        b = self.meko.artifact_put("report.md", b"# Report\n", "text/markdown", self.dp)
        self.assertEqual(a["content_hash"], b["content_hash"])
        got = self.meko.artifact_get(a["content_hash"], self.dp)
        self.assertEqual(got["content"], "# Report\n")
        self.assertEqual(got["encoding"], "utf-8")

    def test_selflearning_verify_improves_after_learning(self):
        before = self.meko.context_search("EU checkout fails with 3DS timeout", self.dp, agent_id="triage-agent")
        self.assertEqual(before["learning_match"]["band"], "low")
        status = self.meko.selflearning_status(self.dp)
        self.assertEqual(status["bands"]["low"], 1)
        self.assertIn("add_context", [t["todo_id"] for t in status["todos"]])
        sf = self.meko.selflearning_shortfalls("add_context", self.dp)["shortfalls"]
        self.assertEqual(len(sf), 1)
        mid = self.meko.memory_add(
            "[Learning] EU checkout fails with 3DS timeout\nAliases: 3DS timeout, EU card payment failed\nApproved fix:\n1. Enable SCA retry.\n",
            self.dp,
            agent_id="escalation-agent",
            metadata={"kind": "learning", "status": "approved"},
        )["memory_id"]
        self.meko.memory_promote([mid], self.dp, agent_id="escalation-agent")
        verify = self.meko.selflearning_verify(self.dp, sf[0]["log_id"])
        self.assertEqual(verify["outcome"], "improved")
        self.assertGreater(verify["after"], verify["before"])

    def test_relevance_handles_paraphrase_and_korean(self):
        learning = "EU checkout fails with 3DS timeout. Aliases: 3-D Secure, E-3DS-01, 3DS 타임아웃, EU 카드 결제 실패."
        self.assertGreater(relevance("3DS challenge timing out for EU cards", learning), 0.5)
        self.assertGreater(relevance("EU 카드 결제 3DS 타임아웃", learning), 0.5)
        self.assertLess(relevance("CSV import garbled characters", learning), 0.3)
        self.assertEqual(band_for(0.9), "high")
        self.assertEqual(band_for(0.5), "mid")
        self.assertEqual(band_for(0.1), "low")


if __name__ == "__main__":
    unittest.main()
