# Code2Block research artifact

Code and public analysis data accompanying **Deterministic Recovery of Heterogeneous Software Interactions as SysML v2 Block Models**, by Sung-Chan Park, Cheol Young Park, and Joongyoon Lee (author manuscript, 2026).

The tool extracts webview messages, commands, host events, and package dependencies from JavaScript/TypeScript VS Code extensions, constructs an explicit structural layer, and renders SysML text. This repository provides a standalone research-tool edition, a small executable example, and public projections of archived evaluation results.

## Quick start

Requirements: Node.js 22 or later, npm, and Python 3.11 or later. The standard example and tests use no LLM service or credentials.

```sh
npm ci --ignore-scripts
npm test
npm run example
python -B analysis/recompute.py
python -B -m unittest discover -s analysis -p "test_*.py"
```

The example writes SysML, view metadata, and the extracted structural JSON under `output/example/`. For another source directory:

```sh
node scripts/code2block.js path/to/extension --out output/my-extension --no-workspace-scan --lang en
```

Use a fresh output directory for each recorded experiment. Choose `--extractor regex` for the regular-expression baseline or `--extractor tree-sitter` for the syntax-tree extractor. Add `--folder` for folder aggregation. The default output uses the tool's editor profile; formal validation under an independent SysML implementation requires an appropriate standalone profile and declarations.

## Public contents and reproducibility scope

| Contents | What can be checked |
|---|---|
| `lib/`, `scripts/`, `tests/` | Extraction, structural construction, rendering, invariance checks, and designed local test fixtures |
| `data/rq1-aggregate.json` | Archived stratum populations, judgment counts, point estimates, and reported intervals |
| `data/rq4-attempts.json` | Numeric outcomes for all 30 matched-policy attempts, including the five timeouts |
| `analysis/recompute.py` | RQ1 primary point estimates and the RQ4 attempt/output/pass, agreement, time, and observed-cost summaries |
| `validation/` | Runner for a separately obtained official SysML Pilot Implementation and its matching library |
| `provenance.json` | Source identities and the relationship between retained files and this public edition |

The public data reproduce the reported RQ1 primary point estimates (B: 0.80835; A: 0.86375; estimated additional correct connections: 58.75, rounded to 58.8) and RQ4 summaries (30 attempts, 25 returned models, 13 official passes, 25 exact textual relation sets). Timeout costs remain unobserved. Archived RQ1 intervals are supplied as reported results; the public aggregate data do not regenerate bootstrap intervals or the original sample selection.

Company product source, expert-level free-text judgments, original prompts and generated company models, and internal editor binaries remain in the retained research archive. Thus this release supports tool execution on the included example or user-supplied source and numerical reanalysis of the public projections. Full historical source-extraction and official-validation replay depends on the corresponding retained inputs. Designed fixtures demonstrate local implementation behavior; they are separate from the paper's measured product outcomes.

## Packaging adaptations

The starting point is the inspection snapshot at commit `a5f35f5e1dd752b7da72c19bce9e7df706449a24`; historical experiments retain their own versions. The public edition:

- resolves optional editor integration only through an explicit `SELAB_EX_REPO` path;
- installs dependencies through the documented npm command;
- uses explicit `CODE2BLOCK_API_KEY` and `CODE2BLOCK_API_URL` variables for optional enrichment;
- records batch provenance relative to this standalone repository.

Optional live enrichment is invoked only with `--enrich`; specify the model with `--model`. Offline tests exercise enrichment with mocks. The historical LLM experiments are reported data, not live calls made by the test suite. Product-editor probes are optional integrations and require a separately supplied compatible editor checkout.

## Citation and status

The accompanying manuscript is an author draft prepared for Software. A journal citation and archival DOI can be added when available. See `CITATION.cff`. This public artifact does not imply journal acceptance or completed production certification.

## License and access

Repository access is public. A reuse license is awaiting the authors' selection; no additional reuse permission is granted here. Third-party dependencies retain their own licenses and are fetched using the pinned npm lockfile.
