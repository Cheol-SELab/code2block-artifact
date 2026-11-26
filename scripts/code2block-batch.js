#!/usr/bin/env node
"use strict";

/*----------------------------------------------------------------------------+-
code2block-batch — 여러 입력 폴더를 한 번에 변환·검증하고 판정 기록을 남긴다(계획서 §6.2 · §7)
-+----------------------------------------------------------------------------+-
- 사용(저장소 루트에서)
  * node <스킬>/source2block/scripts/code2block-batch.js <목록.json> [--probe]
  * node <스킬>/source2block/scripts/code2block-batch.js --out <폴더> <입력 폴더>... [--probe]
  * --extractor tree-sitter(기본) | regex — 사실 추출기(lib/extractors.js). 출처 tool.extractor 에 이름·판을 남긴다
  * --probe 는 EX 체크아웃의 렌더 프로브를 쓴다(lib/exRepo.js 순서로 찾는다 — 못 찾으면 멈춘다)
- 목록 파일(`code-sv-batch-v0.1`)
    { "schema": "code-sv-batch-v0.1", "outDir": "out/code2block",
      "inputs": [ { "dir": "packages/selab-collab", "gold": "gold/selab-collab.gold.json", "units": ["file", "folder"] } ] }
  * 경로는 목록 파일 기준. gold · units 는 선택(units 기본 file + folder)
- 입력마다 <outDir>/<이름>/ 에 — .sysml 만 그 폴더에, 나머지 기록은 meta/ 에(code2block 과 같은 배치, 2026-11-05)
  * <이름>_sv.sysml · <이름>_sv_folder.sysml · view/*.selab · meta/<이름>_sv*.json
  * meta/validation.json — 단위별 L0(구조층 계약, lib/validate.js) + (--probe) L3 렌더 프로브 요약
    + (--probe) 층별로 가른 L1 · L2 · LC(구조층 수 ↔ 언어 서버 그래프 수, 2026-11-16 추가 — 기존 L3 칸은 그대로 둔다)
    · L1 = rust-lsp 진단: 프로브 출력의 「진단 N건」·「[오류] …」·「진단 미수신」 줄에서 읽는다
    · L2 = 편집기 호스트 변환(buildBlockModel)이 버린 관계 — **프로브는 이것을 따로 내지 않고** L3 의 「사라진 관계」에 섞는다.
      그래서 EX 의 LspClient · BlockModelBuilder 를 읽기 전용으로 불러 그래프 엣지와 변환 결과를 직접 대조한다(runL2).
      L3 의 「사라진 관계」 수는 L2 에서 버린 것까지 포함한다(웹뷰까지 간 뒤 사라진 것만 = L3 − L2 근사).
    · L3 = 화면에 안 나온 요소 + 사라진 관계(프로브 --strict 판정과 같은 셈)
  * meta/provenance.json — 입력 저장소 커밋·변경 여부 · 도구 커밋·code2block 변경 여부 · 계약 이름 · node · 옵션 · 시간 ·
    (--probe) rust-lsp 바이너리 sha256
  * meta/evaluation.json — gold 가 있으면 정답 대조(파일 단위, lib/evaluate.js)
- <outDir>/summary.json · summary.md — 입력 × 단위 지표 표
- 종료 코드: 0 = 모든 L0 통과(+ --probe 면 모든 프로브 통과) · 1 = 하나라도 실패 · 2 = 인자 오류
- 원칙: 실패를 건너뛰지 않는다 — 변환이 죽은 입력도 표에 「변환 실패」로 남기고 종료 코드에 반영한다
-+----------------------------------------------------------------------------*/

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync, spawnSync } = require("child_process");
const { convertFolder, validateStructure, evaluateStructure, META_DIR } = require("../lib");
const { STRUCTURE_SCHEMA } = require("../lib/structure");
const { VALIDATION_SCHEMA } = require("../lib/validate");
const { prepareExtractor, DEFAULT_EXTRACTOR } = require("../lib/extractors");

const { findExRepo } = require("../lib/exRepo");

// 도구(이 스킬)가 든 저장소 — 출처의 tool 칸. 렌더 프로브만 EX 체크아웃에서 돈다(lib/exRepo.js 순서로 찾는다).
const TOOL_ROOT = path.resolve(__dirname, "..");
const TOOL_PATHSPEC = ".";
const EX = findExRepo();
const EX_ROOT = EX.dir;
const PROBE = EX_ROOT ? path.join(EX_ROOT, "packages", "selab-block-editor", "scripts", "probe-sysml-render.mjs") : null;
const PROVENANCE_SCHEMA = "code-sv-provenance-v0.1";
const BATCH_SCHEMA = "code-sv-batch-v0.1";

function parseArgs(argv) {
  const args = { list: null, outDir: null, inputs: [], probe: false, extractor: DEFAULT_EXTRACTOR };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--probe") args.probe = true;
    else if (a === "--extractor") args.extractor = argv[++i];
    else if (a === "--out") args.outDir = argv[++i];
    else if (a.startsWith("--")) throw new Error(`알 수 없는 인자: ${a}`);
    else if (!args.outDir && !args.list && a.endsWith(".json")) args.list = a;
    else args.inputs.push(a);
  }
  if (args.list) {
    const listPath = path.resolve(args.list);
    const list = JSON.parse(fs.readFileSync(listPath, "utf8"));
    if (list.schema !== BATCH_SCHEMA) throw new Error(`목록 파일 schema 가 ${BATCH_SCHEMA} 가 아니다`);
    const base = path.dirname(listPath);
    return {
      probe: args.probe,
      extractor: args.extractor,
      outDir: path.resolve(base, list.outDir || "code2block-out"),
      inputs: (list.inputs || []).map((x) => ({ dir: path.resolve(base, x.dir), gold: x.gold ? path.resolve(base, x.gold) : null, units: x.units || ["file", "folder"] })),
    };
  }
  if (!args.outDir || !args.inputs.length) throw new Error("목록 파일 하나, 또는 --out <폴더> 와 입력 폴더가 필요합니다.");
  return { probe: args.probe, extractor: args.extractor, outDir: path.resolve(args.outDir), inputs: args.inputs.map((d) => ({ dir: path.resolve(d), gold: null, units: ["file", "folder"] })) };
}

function git(dir, gitArgs) {
  try {
    return execFileSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// 저장소 안이면 저장소 기준 경로, 밖이면 폴더 이름만(사용자 경로를 기록에 남기지 않는다).
function displayPath(abs) {
  const top = git(abs, ["rev-parse", "--show-toplevel"]);
  if (!top) return path.basename(abs);
  const rel = path.relative(top, abs).split(path.sep).join("/");
  return `${path.basename(top)}/${rel}`;
}

function sourceState(dir, pathspec) {
  const commit = git(dir, ["rev-parse", "HEAD"]);
  const status = git(dir, ["status", "--porcelain", "--", pathspec || "."]);
  return { commit, dirty: status === null ? null : status.length > 0 };
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// 렌더 프로브가 고르는 것과 같은 규칙 — 후보 중 가장 새 rust-lsp 바이너리
function rustLspBinary() {
  if (process.env.LSP_BIN && fs.existsSync(process.env.LSP_BIN)) return process.env.LSP_BIN;
  const exe = process.platform === "win32" ? "sysml-lsp.exe" : "sysml-lsp";
  if (!EX_ROOT) return null;
  const base = path.join(EX_ROOT, "packages", "selab-rust-lsp");
  const found = [path.join(base, "target", "debug", exe), path.join(base, "target", "release", exe), path.join(base, "vscode-ext", "bin", exe)]
    .filter((p) => fs.existsSync(p))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return found[0] || null;
}

// 프로브 출력(파일 하나)에서 L1(진단)·L3(사라진 것) 수치를 가른다. 칸을 못 읽으면 null — 0 으로 메우지 않는다.
function parseProbeOutput(out) {
  const num = (re) => {
    const m = out.match(re);
    return m ? Number(m[1]) : null;
  };
  const lines = out.split(/\r?\n/);
  const diag = lines.filter((l) => /^ {2}\[(오류|경고|정보|힌트|\d+)\] /.test(l)).map((l) => l.trim());
  const unreceived = /진단 미수신/.test(out);
  const pageErrors = lines.filter((l) => /^ {2}페이지 오류: /.test(l)).map((l) => l.trim());
  const hiddenElements = num(/화면에 안 나온 요소 (\d+)개/);
  const lostRelations = num(/사라진 관계 (\d+)개/);
  return {
    L1: {
      // 줄 머리에 고정 — 「진단 미수신 … (「진단 0건」이 아니다)」 문장 속 「진단 0건」 을 수치로 읽지 않게
      diagnostics: num(/^진단 (\d+)건/m),
      errors: diag.filter((l) => l.startsWith("[오류]")).length,
      warnings: diag.filter((l) => l.startsWith("[경고]")).length,
      hints: diag.filter((l) => l.startsWith("[힌트]") || l.startsWith("[정보]")).length,
      unreceived,
      messages: diag.slice(0, 5),
    },
    L3: {
      screenBlocks: num(/화면 블록 (\d+)개/),
      edges: num(/화면 엣지 (\d+)개/),
      hiddenElements,
      absorbedItems: num(/칸에 흡수돼 안 보이는 항목 (\d+)개/),
      lostRelations,
      lost: hiddenElements === null || lostRelations === null ? null : hiddenElements + lostRelations,
      lostDetails: lines.filter((l) => /^ {2}(요소|사라진 관계): /.test(l)).map((l) => l.trim()).slice(0, 5),
      // 「(참고)」 줄 — 프로브가 손실이 아니라고 본 것(아이템 흡수 · 그룹 흡수 · 투영). 결함 주입에서 오분류를 드러내는 데 쓴다
      references: lines.filter((l) => /^ {2}\(참고\) /.test(l)).map((l) => l.trim()),
      pageErrors,
      fatal: (lines.find((l) => l.startsWith("FATAL:")) || null),
    },
  };
}

function runProbe(sysml, pngDir) {
  const t = Date.now();
  const r = spawnSync(process.execPath, [PROBE, sysml, "--strict", "--png", pngDir, "--viewport", "3200x2200"], { cwd: EX_ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout || ""}${r.stderr || ""}`;
  const parsed = parseProbeOutput(out);
  const l1 = parsed.L1;
  return {
    layer: "L3",
    exitCode: r.status,
    pass: r.status === 0,
    edges: parsed.L3.edges,
    hiddenElements: parsed.L3.hiddenElements,
    lostRelations: parsed.L3.lostRelations,
    diagnostics: l1.diagnostics,
    durationMs: Date.now() - t,
    tail: r.status === 0 ? undefined : out.split(/\r?\n/).filter(Boolean).slice(-8),
    // 층별로 가른 칸(2026-11-16) — 위 칸은 예전 그대로
    lost: parsed.L3.lost,
    screenBlocks: parsed.L3.screenBlocks,
    absorbedItems: parsed.L3.absorbedItems,
    lostDetails: parsed.L3.lostDetails,
    references: parsed.L3.references,
    pageErrors: parsed.L3.pageErrors,
    fatal: parsed.L3.fatal,
    L1: {
      layer: "L1",
      // 진단 오류(severity 1)가 없고, 진단을 받았고, 프로브가 실행 불가(2)로 끝나지 않았을 때만 통과
      pass: r.status !== 2 && !l1.unreceived && l1.diagnostics !== null && l1.errors === 0,
      ...l1,
    },
  };
}

// ── L2 — 편집기 호스트 변환(buildBlockModel)이 버린 관계 ─────────────────────
// 블록 다이어그램에서 선으로 그리지 않는 소유 관계(프로브 OWNERSHIP_KINDS 와 같다)
const OWNERSHIP_KINDS = new Set(["containment", "composition", "shared", "namespaceimport"]);
// BlockModelBuilder.BLOCK_EDGE_KINDS 사본 — 사유를 가르는 데만 쓴다(버림 판정은 실제 변환 결과로 한다)
const BLOCK_EDGE_KINDS = new Set(["containment", "specialization", "inheritance", "generalization", "association", "allocation", "dependency", "featuretyping", "typefeaturing", "subsetting", "redefinition", "connection", "interface", "binding", "connector", "connectionusage", "interfaceusage", "flow", "flowconnectionusage"]);

const kindOf = (x) => String((x && (x.kind || x.type)) || "").trim().toLowerCase();

// LSP 그래프(graph)와 buildBlockModel 결과(model)를 대조해 버려진 관계·요소를 리턴한다(순수 함수 — 시험 대상).
//   남았다 = 같은 id · uniquify 접미(~…)를 뗀 id · 투영 엣지의 data.inheritedFrom 중 하나가 원 엣지 id 와 같다.
function l2Drops(graph, model) {
  const kept = new Set();
  for (const e of model.edges || []) {
    const id = String(e.id || "");
    kept.add(id);
    kept.add(id.replace(/~[^~]*$/, ""));
    if (e.data && e.data.inheritedFrom) kept.add(String(e.data.inheritedFrom));
  }
  const keptNodes = new Set();
  for (const n of model.nodes || []) {
    keptNodes.add(String(n.id));
    for (const b of n.borderNodes || []) keptNodes.add(String(b.id || b.qualifiedName || ""));
  }
  const endpointKept = (id) => {
    const s = String(id);
    for (const k of keptNodes) if (k === s || k.endsWith(`::${s}`) || s.endsWith(`::${k}`)) return true;
    return false;
  };
  const droppedRelations = [];
  for (const e of graph.edges || []) {
    const kind = kindOf(e);
    if (OWNERSHIP_KINDS.has(kind) || kept.has(String(e.id))) continue;
    let reason;
    if (!BLOCK_EDGE_KINDS.has(kind)) reason = "블록 에디터가 그리지 않는 관계 종류";
    else if (String(e.source) === String(e.target)) reason = "자기 자신을 잇는 관계";
    else if (!endpointKept(e.source) || !endpointKept(e.target)) reason = "끝점이 블록·포트로 남지 않는다";
    else reason = "같은 끝점·종류의 다른 관계에 합쳐졌다(중복 제거)";
    droppedRelations.push({ id: e.id, kind, source: e.source, target: e.target, label: e.label || null, reason });
  }
  const payload = new Set((graph.edges || []).map((e) => e.data && e.data.payloadQn).filter(Boolean).map(String));
  const root = (graph.nodes || []).find((n) => !n.parent && /package/i.test(n.kind || ""));
  const droppedNodes = (graph.nodes || [])
    .filter((n) => n !== root && !keptNodes.has(String(n.id)) && !payload.has(String(n.id)) && !(n.qualifiedName && payload.has(String(n.qualifiedName))))
    .map((n) => ({ id: n.id, kind: n.kind }));
  return { droppedRelations, droppedNodes };
}

// ── LC — 구조층 수 ↔ 언어 서버 그래프 수 대조(2026-11-16) ─────────────────────
// 렌더러는 구조층의 블록·외부 블록을 part, 인터페이스를 interface, 아이템을 flow, 의존을 dependency 로 하나씩 쓴다.
// 그래서 언어 서버가 읽은 그래프의 수가 구조층에서 센 수와 같아야 한다. 다르면 .sysml 이 뜻한 것과 다르게 읽혔다는 뜻이다
// — 오류 없이 다음 문장을 흡수한 `;` 누락, 본문 있는 연결(블록으로 바뀜), 정의 안 된 타입의 part 등(결함 주입에서 어느 층도 못 잡던 것).
const LC_EDGE_KINDS = { interfaces: ["interface", "interfaceusage"], flows: ["flow", "flowconnectionusage"], dependencies: ["dependency"] };

// 구조층에서 기대 수를 센다(파일·폴더 단위 — 서브시스템 관계도는 그리는 규칙이 달라 null).
function expectedCounts(structure) {
  if (!structure || structure.unit === "subsystem") return null;
  return {
    parts: structure.blocks.length + structure.externals.length,
    interfaces: structure.interfaces.length,
    flows: structure.interfaces.reduce((n, i) => n + i.items.length, 0),
    dependencies: structure.dependencies.length,
    otherRelations: 0,
  };
}

// 그래프 수를 세어 기대 수와 맞대 본다(순수 함수 — 시험 대상). otherRelations = 소유 관계·위 세 종류가 아닌 관계 수.
function countCheck(graph, expected) {
  const edges = (graph && graph.edges) || [];
  const nodes = (graph && graph.nodes) || [];
  const known = new Set([...Object.values(LC_EDGE_KINDS).flat(), ...OWNERSHIP_KINDS]);
  const actual = {
    parts: nodes.filter((n) => /^partusage$/i.test(String(n.kind || ""))).length,
    interfaces: edges.filter((e) => LC_EDGE_KINDS.interfaces.includes(kindOf(e))).length,
    flows: edges.filter((e) => LC_EDGE_KINDS.flows.includes(kindOf(e))).length,
    dependencies: edges.filter((e) => LC_EDGE_KINDS.dependencies.includes(kindOf(e))).length,
    otherRelations: edges.filter((e) => !known.has(kindOf(e))).length,
  };
  if (!expected) return { layer: "LC", pass: null, actual, expected: null, diffs: [] };
  const diffs = Object.keys(expected).filter((k) => expected[k] !== actual[k]).map((k) => ({ kind: k, expected: expected[k], actual: actual[k] }));
  return { layer: "LC", pass: diffs.length === 0, actual, expected, diffs };
}

// ── LS — 구조층 ↔ 언어 서버 그래프 구조 동등(2026-11-17, 후속) ─────────────────
// LC 는 수만 맞댄다 — 수가 그대로인 결함(흐름 방향 뒤집음 · 아이템 이름 바꿈)은 못 잡는다(결함 주입 0/6).
// LS 는 같은 그래프에서 관계 하나하나를 구조층과 맞댄다: 흐름 = (이름, 출발 블록, 도착 블록) · 인터페이스 = 끝 블록 쌍(순서 없음) ·
// 의존 = (출발, 도착). 블록은 포트 QN 에서 「Code-to-<이름>::<이름>::」 뒤 경로(파일) 또는 바깥 블록 이름으로 되돌린다.
// 파일 단위만(폴더·서브시스템 단위는 블록 이름 규칙이 달라 null).
function blockOfQn(qn, root) {
  let q = String(qn || "").replace(/::Port(?:_\d+)?$/, "");
  const head = `Code-to-${root}::`;
  if (q.startsWith(head)) q = q.slice(head.length);
  if (q.startsWith(`${root}::`)) return q.slice(root.length + 2).split("::").join("/");
  return q;
}
const endName = (e) => String(e).replace(/^(?:file|external|folder):/, "");
function expectedRelations(structure) {
  // 파일 단위 구조층은 unit 칸이 없다(폴더 = "folder" · 서브시스템 = "subsystem" 만 적힌다)
  if (!structure || (structure.unit && structure.unit !== "file")) return null;
  const pair = (a, b) => [a, b].sort().join(" <> ");
  return {
    root: structure.name || null,
    flows: structure.interfaces.flatMap((i) => i.items.map((x) => `${x.name} | ${endName(x.from)} -> ${endName(x.to)}`)),
    interfaces: structure.interfaces.map((i) => pair(endName(i.ends[0]), endName(i.ends[1]))),
    dependencies: structure.dependencies.map((d) => `${endName(d.from)} -> ${endName(d.to)}`),
  };
}
// 여러 벌 집합(같은 관계가 두 번이면 두 번 센다)의 차 — 앞에만 있는 것
function multisetMinus(a, b) {
  const left = new Map();
  for (const x of b) left.set(x, (left.get(x) || 0) + 1);
  const out = [];
  for (const x of a) {
    const n = left.get(x) || 0;
    if (n > 0) left.set(x, n - 1); else out.push(x);
  }
  return out;
}
function structureCheck(graph, expected, root) {
  if (!expected) return { layer: "LS", pass: null, missing: [], extra: [] };
  const edges = (graph && graph.edges) || [];
  const pair = (a, b) => [a, b].sort().join(" <> ");
  const actual = {
    flows: edges.filter((e) => LC_EDGE_KINDS.flows.includes(kindOf(e))).map((e) => `${e.label} | ${blockOfQn(e.source, root)} -> ${blockOfQn(e.target, root)}`),
    interfaces: edges.filter((e) => LC_EDGE_KINDS.interfaces.includes(kindOf(e))).map((e) => pair(blockOfQn(e.source, root), blockOfQn(e.target, root))),
    dependencies: edges.filter((e) => LC_EDGE_KINDS.dependencies.includes(kindOf(e))).map((e) => `${blockOfQn(e.source, root)} -> ${blockOfQn(e.target, root)}`),
  };
  const missing = [], extra = [];
  for (const k of ["flows", "interfaces", "dependencies"]) {
    for (const x of multisetMinus(expected[k], actual[k])) missing.push(`${k}: ${x}`);
    for (const x of multisetMinus(actual[k], expected[k])) extra.push(`${k}: ${x}`);
  }
  return { layer: "LS", pass: missing.length === 0 && extra.length === 0, missing, extra };
}

// rust-lsp 로 그래프를 받아 buildBlockModel 에 넣고 l2Drops 로 가른다. EX 파일은 읽기만 한다.
// options.relations(expectedRelations 결과) + options.root(패키지 이름)가 있으면 LS 구조 동등도 해 equivalence 칸에 담는다.
// options.expected(expectedCounts 결과)가 있으면 같은 그래프로 LC 수 대조도 해 counts 칸에 담는다.
async function runL2(sysml, options = {}) {
  const exRoot = options.exRoot || EX_ROOT;
  const binary = options.binary || rustLspBinary();
  const t = Date.now();
  if (!exRoot || !binary) return { layer: "L2", pass: false, error: "EX 체크아웃 또는 rust-lsp 바이너리 없음" };
  const { pathToFileURL } = require("url");
  let lsp = null;
  try {
    const client = await import(pathToFileURL(path.join(exRoot, "packages", "selab-rust-lsp", "tests", "conformance", "lib", "lsp-client.mjs")).href);
    const { buildBlockModel } = require(path.join(exRoot, "packages", "selab-block-editor", "src", "panel", "BlockModelBuilder.js"));
    lsp = new client.LspClient("rust", binary, [], { requestTimeoutMs: 30000 });
    await lsp.initialize();
    const uri = client.fileUri(path.resolve(sysml));
    const text = fs.readFileSync(sysml, "utf8");
    lsp.didOpen(uri, text);
    const graph = await lsp.exec("selab.diagram.getGraphEx", [{ uri, text, includeCst: true, includeVisibilityConfig: false }]);
    let model;
    try {
      model = buildBlockModel(graph);
    } catch (e) {
      return { layer: "L2", pass: false, error: `buildBlockModel 예외: ${e.message}`, counts: countCheck(graph || {}, options.expected || null), durationMs: Date.now() - t };
    }
    const { droppedRelations, droppedNodes } = l2Drops(graph || {}, model || {});
    const counts = countCheck(graph || {}, options.expected || null);
    const equivalence = structureCheck(graph || {}, options.relations || null, options.root || null);
    const relations = (graph.edges || []).filter((e) => !OWNERSHIP_KINDS.has(kindOf(e))).length;
    return {
      layer: "L2",
      pass: droppedRelations.length === 0,
      relations,
      droppedRelations: droppedRelations.length,
      droppedNodes: droppedNodes.length,
      examples: droppedRelations.slice(0, 5),
      nodeExamples: droppedNodes.slice(0, 5),
      counts,
      equivalence,
      ...(options.returnGraph ? { graph } : {}),
      durationMs: Date.now() - t,
    };
  } catch (e) {
    return { layer: "L2", pass: false, error: e.message, durationMs: Date.now() - t };
  } finally {
    if (lsp) await lsp.shutdown().catch(() => {});
  }
}

function metrics(structure) {
  const side = structure.sidecar || {};
  const len = (x) => (Array.isArray(x) ? x.length : 0);
  return {
    blocks: len(structure.blocks),
    externals: len(structure.externals),
    interfaces: len(structure.interfaces),
    items: (structure.interfaces || []).reduce((n, i) => n + len(i.items), 0),
    dependencies: len(structure.dependencies),
    unpairedSends: len(side.unpairedSends),
    unpairedReceives: len(side.unpairedReceives),
    unresolvedCommands: len(side.unresolvedCommands),
  };
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function uniqueName(dir, used) {
  let name = path.basename(dir);
  for (let n = 2; used.has(name); n++) name = `${path.basename(dir)}-${n}`;
  used.add(name);
  return name;
}

// 층별 칸 — validation.json 단위 항목에서 표 행 칸을 만든다(시험 대상)
function layerCells(entry) {
  const l3 = entry.L3;
  if (!l3) return { L1: null, L1Errors: null, L1Unreceived: null, LC: null, LCDiffs: null, LS: null, LSDiffs: null, L2: null, L2Dropped: null, L3Lost: null };
  return {
    L1: l3.L1 ? l3.L1.pass : null,
    L1Errors: l3.L1 ? l3.L1.errors : null,
    L1Unreceived: l3.L1 ? l3.L1.unreceived : null,
    LC: entry.L2 && entry.L2.counts ? entry.L2.counts.pass : null,
    LCDiffs: entry.L2 && entry.L2.counts && entry.L2.counts.diffs ? entry.L2.counts.diffs.length : null,
    LS: entry.L2 && entry.L2.equivalence ? entry.L2.equivalence.pass : null,
    LSDiffs: entry.L2 && entry.L2.equivalence && entry.L2.equivalence.pass !== null ? entry.L2.equivalence.missing.length + entry.L2.equivalence.extra.length : null,
    L2: entry.L2 ? entry.L2.pass : null,
    L2Dropped: entry.L2 && !entry.L2.error ? entry.L2.droppedRelations : null,
    L3Lost: l3.lost === undefined ? null : l3.lost,
  };
}

async function runInput(input, name, options, binary) {
  const outDir = path.join(options.outDir, name);
  const metaDir = path.join(outDir, META_DIR);
  fs.mkdirSync(metaDir, { recursive: true });
  const startedAt = new Date().toISOString();
  const validation = { schema: VALIDATION_SCHEMA, input: displayPath(input.dir), units: {} };
  const row = { name, input: validation.input, units: {} };
  const durations = {};
  let fileStructure = null;
  for (const unit of input.units) {
    const t = Date.now();
    try {
      const { structure, files } = convertFolder(input.dir, { outDir, viewDir: path.join(outDir, "view"), workspaceRoot: outDir, unit, extractor: options.extractor });
      if (unit === "file") fileStructure = structure;
      const l0 = validateStructure(structure, { inputDir: input.dir });
      const entry = { L0: l0 };
      if (options.probe) {
        entry.L3 = runProbe(files.sysml, path.join(outDir, `png-${unit}`));
        entry.L1 = entry.L3.L1;
        entry.L2 = await runL2(files.sysml, { binary, expected: expectedCounts(structure), relations: expectedRelations(structure), root: structure.input.name });
      }
      validation.units[unit] = entry;
      row.units[unit] = { ...metrics(structure), L0: l0.pass, L0Failed: l0.checks.filter((c) => !c.pass).map((c) => c.id), L3: entry.L3 ? entry.L3.pass : null, edges: entry.L3 ? entry.L3.edges : null, lostRelations: entry.L3 ? entry.L3.lostRelations : null, ...layerCells(entry) };
    } catch (e) {
      validation.units[unit] = { error: e.message };
      row.units[unit] = { error: e.message };
    }
    durations[unit] = Date.now() - t;
  }
  writeJson(path.join(metaDir, "validation.json"), validation);

  if (input.gold) {
    try {
      if (!fileStructure) throw new Error("파일 단위 산출이 없어 대조할 수 없다(units 에 file 이 필요)");
      const evaluation = evaluateStructure(fileStructure, JSON.parse(fs.readFileSync(input.gold, "utf8")));
      writeJson(path.join(metaDir, "evaluation.json"), evaluation);
      row.evaluation = { interfaces: evaluation.interfaces, items: evaluation.items };
    } catch (e) {
      row.evaluation = { error: e.message };
    }
  }

  const provenance = {
    schema: PROVENANCE_SCHEMA,
    generatedAt: startedAt,
    input: { path: validation.input, ...sourceState(input.dir) },
    tool: {
      // 워크트리 폴더 이름이 아니라 원격 저장소 이름(selab-coderay) — 없으면 폴더 이름
      repo: path.basename(git(TOOL_ROOT, ["remote", "get-url", "origin"]) || git(TOOL_ROOT, ["rev-parse", "--show-toplevel"]) || TOOL_ROOT).replace(/\.git$/, ""),
      path: TOOL_PATHSPEC,
      ...sourceState(TOOL_ROOT, TOOL_PATHSPEC),
      structureSchema: STRUCTURE_SCHEMA,
      validationSchema: VALIDATION_SCHEMA,
      extractor: options.extractorInfo,
    },
    runtime: { node: process.version, platform: process.platform },
    options: { units: input.units, probe: options.probe, extractor: options.extractor, gold: input.gold ? path.basename(input.gold) : null },
    durationMs: durations,
    rustLsp: options.probe && binary
      ? { exRepo: { commit: git(EX_ROOT, ["rev-parse", "HEAD"]) }, binary: path.relative(EX_ROOT, binary).split(path.sep).join("/"), sha256: sha256File(binary), mtime: fs.statSync(binary).mtime.toISOString() }
      : null,
  };
  writeJson(path.join(metaDir, "provenance.json"), provenance);
  return row;
}

function cell(v) {
  return v === null || v === undefined ? "—" : String(v);
}

// 층별 칸: 수치 + 판정 기호(판정이 없으면 수치만, 수치도 없으면 —)
function layerCell(v, pass) {
  if (v === null || v === undefined) return pass === false ? "✗" : "—";
  return pass === null || pass === undefined ? String(v) : `${pass ? "✓" : "✗"} ${v}`;
}

function summaryMarkdown(rows, options) {
  const lines = [
    "# code2block 일괄 실행 결과",
    "",
    `- 생성: ${new Date().toISOString()} · 추출기 ${options.extractor} · 렌더 프로브 ${options.probe ? "실행" : "생략"}`,
    "",
    "| 입력 | 단위 | 블록 | 외부 | 인터페이스(아이템) | 의존 | 짝 없음(송신·수신·명령) | L0 | L3 | 화면 엣지 | 사라진 관계 | L1 진단 오류 | LC 수 어긋남 | LS 구조 어긋남 | L2 버린 관계 | L3 사라진 요소 |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows) {
    for (const [unit, u] of Object.entries(r.units)) {
      if (u.error) {
        lines.push(`| ${r.input} | ${unit} | 변환 실패: ${u.error} |||||||||||||`);
        continue;
      }
      const l0 = u.L0 ? "✓" : `✗ ${u.L0Failed.join(",")}`;
      const l3 = u.L3 === null ? "—" : u.L3 ? "✓" : "✗";
      lines.push(`| ${r.input} | ${unit} | ${u.blocks} | ${u.externals} | ${u.interfaces}(${u.items}) | ${u.dependencies} | ${u.unpairedSends} · ${u.unpairedReceives} · ${u.unresolvedCommands} | ${l0} | ${l3} | ${cell(u.edges)} | ${cell(u.lostRelations)} | ${layerCell(u.L1Unreceived ? "미수신" : u.L1Errors, u.L1)} | ${layerCell(u.LCDiffs, u.LC)} | ${layerCell(u.LSDiffs, u.LS)} | ${layerCell(u.L2Dropped, u.L2)} | ${layerCell(u.L3Lost, u.L3Lost === null || u.L3Lost === undefined ? null : u.L3Lost === 0)} |`);
    }
  }
  lines.push("", "- L1 = rust-lsp 진단 오류 수(severity 1, 「미수신」 은 진단을 못 받음) · L2 = 편집기 호스트 변환(buildBlockModel)이 버린 관계 수 · " +
    "L3 사라진 요소 = 화면에 안 나온 요소 + 사라진 관계(L2 에서 버린 관계 포함)");
  const evaluated = rows.filter((r) => r.evaluation);
  if (evaluated.length) {
    lines.push("", "## 정답 대조(파일 단위)", "", "| 입력 | 인터페이스 정밀도 | 재현율 | F1 | 아이템 정밀도 | 재현율 |", "|---|---|---|---|---|---|");
    for (const r of evaluated) {
      if (r.evaluation.error) {
        lines.push(`| ${r.input} | 대조 실패: ${r.evaluation.error} |||||`);
        continue;
      }
      const i = r.evaluation.interfaces;
      const t = r.evaluation.items;
      lines.push(`| ${r.input} | ${cell(i.precision)} | ${cell(i.recall)} | ${cell(i.f1)} | ${cell(t.precision)} | ${cell(t.recall)} |`);
    }
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`[code2block-batch] ${e.message}`);
    console.error("사용: node <스킬>/source2block/scripts/code2block-batch.js <목록.json> [--probe] [--extractor regex|tree-sitter] | --out <폴더> <입력 폴더>... [--probe] [--extractor …]");
    process.exit(2);
  }
  if (options.probe && !EX.found) {
    console.error("[code2block-batch] ✗ --probe 에는 EX(selab-ex-system-modeler) 체크아웃이 필요하다 — 옆 폴더에 받거나 SELAB_EX_REPO 로 알려 준다");
    process.exit(2);
  }
  try {
    options.extractorInfo = (await prepareExtractor(options.extractor)).info;
  } catch (e) {
    console.error(`[code2block-batch] ✗ ${e.message}`);
    process.exit(2);
  }
  fs.mkdirSync(options.outDir, { recursive: true });
  const binary = options.probe ? rustLspBinary() : null;
  if (options.probe && !binary) console.warn("[code2block-batch] ⚠ rust-lsp 바이너리를 못 찾았다 — 프로브가 실패로 끝난다");
  const used = new Set();
  const rows = [];
  for (const input of options.inputs) {
    if (!fs.existsSync(input.dir)) {
      rows.push({ name: path.basename(input.dir), input: path.basename(input.dir), units: { file: { error: "입력 폴더 없음" } } });
      continue;
    }
    const name = uniqueName(input.dir, used);
    console.log(`[code2block-batch] ${name} …`);
    rows.push(await runInput(input, name, options, binary));
  }
  writeJson(path.join(options.outDir, "summary.json"), { schema: "code-sv-batch-summary-v0.1", probe: options.probe, extractor: options.extractorInfo, rows });
  const md = summaryMarkdown(rows, options);
  fs.writeFileSync(path.join(options.outDir, "summary.md"), md, "utf8");
  console.log(md);
  const ok = rows.every((r) => Object.values(r.units).every((u) => !u.error && u.L0 && (u.L3 === null || u.L3)) && !(r.evaluation && r.evaluation.error));
  process.exit(ok ? 0 : 1);
}

// 결함 주입 실험(code2block-faults.js)·시험이 층별 함수를 다시 쓴다 — 직접 실행할 때만 main 을 돈다
if (require.main === module) {
  main().catch((e) => {
    console.error(`[code2block-batch] ${e.stack || e.message}`);
    process.exit(1);
  });
}

module.exports = { parseProbeOutput, l2Drops, expectedCounts, countCheck, expectedRelations, structureCheck, blockOfQn, layerCells, layerCell, summaryMarkdown, runProbe, runL2, rustLspBinary, sha256File, git, EX_ROOT, PROBE };
