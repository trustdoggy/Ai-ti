import unittest

from echo_desk.eval import compare, run_eval, summarize
from echo_desk.llm import DeterministicReasoner


class EvalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result = run_eval(write_files=False, reasoner=DeterministicReasoner())

    def test_shapes(self):
        res = self.result
        self.assertEqual(res["config"]["tickets"], 48)
        meko = res["_meko_outcomes"]
        base = res["_baseline_outcomes"]
        self.assertEqual(len(meko), 48)
        self.assertEqual(len(base), 48)
        self.assertEqual(len(res["per_ticket"]), 96)

    def test_meko_arm_metrics(self):
        m = self.result["summary"]["meko"]
        self.assertEqual(m["by_stage"]["first_time"]["tickets"], 12)
        self.assertEqual(m["by_stage"]["repeat"]["tickets"], 36)
        self.assertEqual(m["by_stage"]["repeat"]["reused"], 36)
        self.assertEqual(m["by_stage"]["repeat"]["escalations"], 0)
        self.assertEqual(m["overall"]["escalations"], 12)
        self.assertEqual(m["overall"]["correct"], 48)
        self.assertEqual(m["overall"]["resolved"], 48)
        self.assertEqual(m["by_stage"]["repeat"]["avg_steps"], 2.0)
        self.assertEqual(m["by_stage"]["first_time"]["avg_steps"], 3.0)

    def test_baseline_arm_and_comparison(self):
        b = self.result["summary"]["baseline"]
        c = self.result["summary"]["comparison"]
        self.assertEqual(b["overall"]["escalations"], 48)
        self.assertEqual(b["overall"]["reused"], 0)
        self.assertEqual(b["overall"]["correct"], 48)
        self.assertEqual(b["by_stage"]["repeat"]["avg_steps"], 3.0)
        self.assertGreater(c["total_token_reduction_pct"], 40)
        self.assertEqual(c["escalation_reduction_pct"], 75.0)
        self.assertGreater(c["meko_repeat_vs_first_time"]["token_reduction_pct"], 25)
        self.assertGreater(c["meko_repeat_vs_baseline_repeat"]["token_reduction_pct"], 40)
        self.assertEqual(c["quality"]["meko_avg_quality"], c["quality"]["baseline_avg_quality"])

    def test_per_ticket_rows_are_consistent(self):
        rows = self.result["per_ticket"]
        meko_rows = [r for r in rows if r["arm"] == "meko"]
        base_rows = [r for r in rows if r["arm"] == "baseline"]
        self.assertTrue(all(r["total_tokens"] == r["input_tokens"] + r["output_tokens"] for r in rows))
        self.assertEqual(sum(r["escalations"] for r in meko_rows), 12)
        self.assertEqual(sum(r["escalations"] for r in base_rows), 48)
        for r in meko_rows:
            if r["stage"] == "repeat":
                self.assertTrue(r["reused"])
                self.assertTrue(r["learning_id"].startswith("mem_"))

    def test_summarize_and_compare_helpers(self):
        meko = summarize(self.result["_meko_outcomes"])
        base = summarize(self.result["_baseline_outcomes"])
        c = compare(meko, base)
        self.assertIn("total_token_reduction_pct", c)
        self.assertEqual(meko["overall"]["tickets"], 48)
        self.assertEqual(base["by_stage"]["repeat"]["tickets"], 36)


if __name__ == "__main__":
    unittest.main()
