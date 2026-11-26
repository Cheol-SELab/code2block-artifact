import copy
import json
from pathlib import Path
import unittest
from recompute import rq1, rq4

DATA = Path(__file__).resolve().parents[1]/'data'

class RecomputeTests(unittest.TestCase):
    def setUp(self):
        self.a=json.loads((DATA/'rq1-aggregate.json').read_text())
        self.b=json.loads((DATA/'rq4-attempts.json').read_text())

    def test_archived_point_estimates_and_denominators(self):
        a,b=rq1(self.a),rq4(self.b)
        self.assertAlmostEqual(a['diff_correct'],58.75)
        self.assertAlmostEqual(a['B_paired'],0.8083538083538084)
        self.assertEqual((b['attempts'],b['returned'],b['official_passes'],b['exact_textual_sets']),(30,25,13,25))
        self.assertEqual(b['missing_cost_attempts'],5)
        self.assertAlmostEqual(float(b['reported_cost_usd']),4.9276594)

    def test_duplicate_attempt_rejected(self):
        self.b['rows'][1]=copy.deepcopy(self.b['rows'][0])
        with self.assertRaises(ValueError):rq4(self.b)

    def test_timeout_is_not_zero_cost(self):
        row=next(r for r in self.b['rows'] if r['timed_out'])
        row['cost_usd']=0
        with self.assertRaises(ValueError):rq4(self.b)

    def test_impossible_judgment_counts_rejected(self):
        self.a['sampled']['b_only_paired']['correct']=100
        with self.assertRaises(ValueError):rq1(self.a)

    def test_inconsistent_relation_count_rejected(self):
        next(r for r in self.b['rows'] if not r['timed_out'])['matched']+=1
        with self.assertRaises(ValueError):rq4(self.b)

if __name__=='__main__':unittest.main()
