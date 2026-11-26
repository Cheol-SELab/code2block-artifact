"""Recompute published point estimates and attempt-level summaries.

This reads public projections of archived measurements. It runs no experiment
and does not reconstruct expert sampling or infer missing timeout usage.
"""
from collections import Counter
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
import json
import math
import statistics

ROOT = Path(__file__).resolve().parents[1]


def rq1(data):
    pop, sampled = data['population'], data['sampled']
    if set(pop) != set(sampled):
        raise ValueError('Population and sample strata differ')
    for key, n in pop.items():
        c, t = sampled[key]['correct'], sampled[key]['total']
        if any(type(v) is not int for v in (n, c, t)) or not 0 <= c <= t <= n:
            raise ValueError('Invalid stratum counts')
    common = ['common_paired_both', 'common_paired_b_only', 'common_paired_a_only']
    fallback = Fraction(sum(sampled[k]['correct'] for k in common),
                        sum(sampled[k]['total'] for k in common))
    def correct(k):
        row = sampled[k]
        if row['total']:
            return pop[k] * Fraction(row['correct'], row['total'])
        if k != 'common_paired_a_only':
            raise ValueError('Unexpected unsampled stratum')
        return pop[k] * fallback
    b = ['common_paired_both', 'common_paired_b_only', 'b_only_paired']
    a = ['common_paired_both', 'common_paired_a_only']
    bc, ac = sum(map(correct, b)), sum(map(correct, a))
    bp, ap = bc / sum(pop[k] for k in b), ac / sum(pop[k] for k in a)
    result = {'B_paired': bp, 'A_paired': ap, 'diff_paired': bp-ap,
              'B_correct': bc, 'A_correct': ac, 'diff_correct': bc-ac}
    for k,v in result.items():
        if not math.isclose(float(v), data['archived_point_estimates'][k], abs_tol=1e-12):
            raise ValueError('Archived point estimate mismatch: '+k)
    return {k:float(v) for k,v in result.items()}


def rq4(data):
    rows = data['rows']
    inputs = ('block-editor-file','block-editor-folder','collab-file',
              'collab-folder','sidebar-view-file','sidebar-view-folder')
    expected = {(name,i) for name in inputs for i in range(1,6)}
    identities = [(r['input'],r['replicate']) for r in rows]
    if len(rows) != 30 or len(set(identities)) != 30 or set(identities) != expected:
        raise ValueError('Expected six inputs with five unique attempts each')
    for row in rows:
        if type(row['timed_out']) is not bool:
            raise ValueError('Timeout must be a boolean')
        if row['timed_out']:
            if row['fenced_model_count'] != 0 or row['cost_usd'] is not None or row['official_errors'] is not None:
                raise ValueError('Timeout outcome or usage must remain unobserved')
        else:
            if row['fenced_model_count'] != 1:
                raise ValueError('Expected one returned model')
            for k in ('official_errors','official_warnings','matched','missing','added','reference_relations','generated_relations'):
                if type(row[k]) is not int or row[k] < 0:
                    raise ValueError('Invalid returned-model count: '+k)
            if row['matched']+row['missing'] != row['reference_relations'] or row['matched']+row['added'] != row['generated_relations']:
                raise ValueError('Inconsistent relation counts')
        for k in ('elapsed_seconds','cost_usd'):
            if row[k] is not None and (not math.isfinite(row[k]) or row[k] < 0):
                raise ValueError('Invalid numeric observation')
    returned = [r for r in rows if not r['timed_out']]
    passed = [r for r in returned if r['official_errors']==0]
    exact = [r for r in returned if r['projection_complete'] is True and r['missing']==0 and r['added']==0]
    costs = [Decimal(str(r['cost_usd'])) for r in rows if r['cost_usd'] is not None]
    return {'attempts':len(rows),'returned':len(returned),'timeouts':sum(r['timed_out'] for r in rows),
            'official_passes':len(passed),'pass_rate_returned':len(passed)/len(returned),
            'pass_rate_attempts':len(passed)/len(rows),'exact_textual_sets':len(exact),
            'reported_cost_usd':str(sum(costs)), 'observed_cost_attempts':len(costs),
            'missing_cost_attempts':len(rows)-len(costs),
            'returned_elapsed_median_seconds':statistics.median(r['elapsed_seconds'] for r in returned),
            'by_input':{name:{'returned':sum(r['input']==name for r in returned),
                              'passed':sum(r['input']==name for r in passed)} for name in inputs}}


def main():
    load=lambda name:json.loads((ROOT/'data'/name).read_text(encoding='utf-8'))
    print(json.dumps({'rq1':rq1(load('rq1-aggregate.json')),
                      'rq4':rq4(load('rq4-attempts.json'))},indent=2))


if __name__=='__main__':
    main()
