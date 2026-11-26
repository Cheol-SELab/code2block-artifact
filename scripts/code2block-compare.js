#!/usr/bin/env node
"use strict";

/*----------------------------------------------------------------------------+-
code2block-compare — 추출기 두 개(기본 A=regex · B=tree-sitter)를 같은 입력·같은 짝짓기 규칙으로 돌려 차이를 낸다(P5 비교 실험)
-+----------------------------------------------------------------------------+-
- 사용(아무 폴더에서)
  * node <스킬>/source2block/scripts/code2block-compare.js --out <폴더> <입력 폴더>... [--a <추출기>] [--b <추출기>] [--batch-a <폴더> --batch-b <폴더>]
  * --a/--b: 비교할 추출기 이름(lib/extractors.js — regex · tree-sitter · tree-sitter-parser). 기본 regex · tree-sitter(예전 사용법 그대로).
    절제 실험(A·B0·B)은 쌍마다 한 번씩 돌린다 — --a regex --b tree-sitter-parser · --a tree-sitter-parser --b tree-sitter.
  * --batch-a/-b: 같은 입력을 code2block-batch.js --probe 로 돌린 결과 폴더(각 추출기) — 있으면 L3(렌더 프로브)를 옮겨 적는다
- 보는 것(입력마다)
  * 사실 — 종류별 A 수 · B 수 · A 에만 · B 에만(값@줄). 구문 오류 노드가 있는 파일 수 · 심은 웹뷰 스크립트가 있는 파일 수
  * 구조층(파일 단위) — 인터페이스 · 아이템 · 의존 · 짝 없음(송신·수신·명령), 아이템 차이 목록, 짝 없음 차이 목록
  * 보조 지표 「A 문맥 기준 짝 없는 수신」(unpairedReceivesRegexContext) — 각 추출기의 짝 없는 수신 중, 그 파일에 정규식 판
    receivesMessages(등록 문맥)가 true 인 것만 센 수. 추출기마다 「수신 문맥」 판정이 달라 짝 없음 수를 그대로 견줄 수 없어서,
    같은 잣대(정규식 문맥)로 다시 센다(2026-11-16, 연구 노트 비교점 8). 정규식 추출기 자신은 원래 짝 없는 수신과 같다.
  * 폴더 단위 — 인터페이스 · 아이템 · 의존
  * L0(구조층 계약) · (있으면) L3 · 결정성(같은 추출기로 두 번 → 같은 구조층) · 시간(사실 추출 합 · 구조층 만들기)
- 출력: <out>/compare.json(전부) · <out>/compare.md(요약 + 판정할 차이 표 — 「판정」 칸은 사람이 채운다)
- 이 도구는 판정하지 않는다. 진짜 정밀도·재현율은 정답 파일(RQ2) 대조(evaluate.js) 뒤에 낸다.
- 비교는 추출기만 다르게 한다 — 짝짓기·관계도 규칙은 같은 커밋의 같은 코드다.
-+----------------------------------------------------------------------------*/

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { buildStructure, coarsenStructure, validateStructure } = require("../lib");
const { collectSources } = require("../lib/collect");
const { prepareExtractor } = require("../lib/extractors");

const KINDS = ["imports", "sends", "receives", "commandsRegistered", "commandConstants", "commandsExecuted", "hostEvents", "globalDefines", "globalUses"];
const SCHEMA = "code-sv-compare-v0.1";

function parseArgs(argv) {
  const a = { outDir: null, inputs: [], batchA: null, batchB: null, a: "regex", b: "tree-sitter" };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--out") a.outDir = argv[++i];
    else if (x === "--a") a.a = argv[++i];
    else if (x === "--b") a.b = argv[++i];
    else if (x === "--batch-a") a.batchA = argv[++i];
    else if (x === "--batch-b") a.batchB = argv[++i];
    else if (x.startsWith("--")) throw new Error(`알 수 없는 인자: ${x}`);
    else a.inputs.push(x);
  }
  if (!a.outDir || !a.inputs.length) throw new Error("--out <폴더> 와 입력 폴더가 필요합니다.");
  if (!a.a || !a.b) throw new Error("--a · --b 에는 추출기 이름이 필요합니다.");
  return a;
}

function git(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

// 사실 차이 — 파일마다 두 추출기를 돌려 종류별로 센다.
function factDiff(dir, ex) {
  const files = collectSources(dir).files;
  const kinds = Object.fromEntries(KINDS.map((k) => [k, { a: 0, b: 0, onlyA: [], onlyB: [] }]));
  const time = { a: 0, b: 0 };
  let syntaxErrorFiles = 0;
  let embeddedFiles = 0;
  let contextDiffers = [];
  const regexContext = new Set(); // 정규식 판 receivesMessages 가 true 인 파일(보조 지표의 잣대)
  for (const rel of files) {
    const src = readText(path.join(dir, rel));
    if (ex.R.extractFacts(src, rel).receivesMessages) regexContext.add(rel);
    let t = process.hrtime.bigint();
    const fa = ex.A.extractFacts(src, rel);
    time.a += Number(process.hrtime.bigint() - t) / 1e6;
    t = process.hrtime.bigint();
    const fb = ex.B.extractFacts(src, rel);
    time.b += Number(process.hrtime.bigint() - t) / 1e6;
    if (fb.syntaxErrors) syntaxErrorFiles++;
    if (fb.embeddedWebview) embeddedFiles++;
    if (fa.receivesMessages !== fb.receivesMessages) contextDiffers.push({ path: rel, a: fa.receivesMessages, b: fb.receivesMessages });
    for (const k of KINDS) {
      const key = (x) => `${x.value}@${x.line}`;
      const sa = new Set(fa[k].map(key));
      const sb = new Set(fb[k].map(key));
      kinds[k].a += sa.size;
      kinds[k].b += sb.size;
      for (const x of sa) if (!sb.has(x)) kinds[k].onlyA.push(`${rel}:${x}`);
      for (const x of sb) if (!sa.has(x)) kinds[k].onlyB.push(`${rel}:${x}`);
    }
  }
  return { files: files.length, kinds, syntaxErrorFiles, embeddedFiles, contextDiffers, regexContext, timeMs: { a: Math.round(time.a), b: Math.round(time.b) } };
}

function itemMap(structure) {
  const m = new Map();
  for (const i of structure.interfaces) {
    for (const it of i.items) {
      const ev = it.evidence && it.evidence[0];
      m.set(`${i.channel} | ${it.name} | ${it.from} → ${it.to}`, { channel: i.channel, name: it.name, from: it.from, to: it.to, at: ev ? `${ev.path}:${ev.line}` : null });
    }
  }
  return m;
}

function unpairedMap(structure) {
  const s = structure.sidecar;
  const m = new Map();
  for (const x of s.unpairedSends) m.set(`송신 | ${x.type} | ${x.path}:${x.line}`, { kind: "송신", name: x.type, at: `${x.path}:${x.line}` });
  for (const x of s.unpairedReceives) m.set(`수신 | ${x.type} | ${x.path}:${x.line}`, { kind: "수신", name: x.type, at: `${x.path}:${x.line}` });
  for (const x of s.unresolvedCommands) m.set(`명령 | ${x.command} | ${x.path}:${x.line}`, { kind: "명령", name: x.command, at: `${x.path}:${x.line}` });
  return m;
}

function diffMaps(a, b) {
  return {
    onlyA: [...a.keys()].filter((k) => !b.has(k)).map((k) => a.get(k)),
    onlyB: [...b.keys()].filter((k) => !a.has(k)).map((k) => b.get(k)),
  };
}

// regexContext(파일 경로 Set)를 주면 보조 지표 unpairedReceivesRegexContext 를 더한다.
function metrics(st, regexContext) {
  const s = st.sidecar;
  const m = {
    interfaces: st.interfaces.length,
    items: st.interfaces.reduce((n, i) => n + i.items.length, 0),
    dependencies: st.dependencies.length,
    unpaired: { sends: s.unpairedSends.length, receives: s.unpairedReceives.length, commands: s.unresolvedCommands.length },
  };
  if (regexContext) m.unpairedReceivesRegexContext = s.unpairedReceives.filter((x) => regexContext.has(x.path)).length;
  return m;
}

function l3From(batchDir, name) {
  if (!batchDir) return null;
  try {
    const v = JSON.parse(fs.readFileSync(path.join(batchDir, name, "meta", "validation.json"), "utf8"));
    return Object.fromEntries(Object.entries(v.units).map(([u, e]) => [u, e.L3 ? { pass: e.L3.pass, edges: e.L3.edges, lostRelations: e.L3.lostRelations } : null]));
  } catch {
    return null;
  }
}

function runSide(dir, extractor) {
  const t = Date.now();
  const st = buildStructure(dir, { extractor });
  const buildMs = Date.now() - t;
  const again = buildStructure(dir, { extractor });
  const folder = coarsenStructure(st, {});
  const l0 = validateStructure(st, { inputDir: dir });
  return { st, folder, buildMs, deterministic: JSON.stringify(again) === JSON.stringify(st), L0: l0.pass, L0Failed: l0.checks.filter((c) => !c.pass).map((c) => c.id) };
}

function compareInput(dir, name, ex, args) {
  const { regexContext, ...facts } = factDiff(dir, ex);
  const A = runSide(dir, ex.A.name);
  const B = runSide(dir, ex.B.name);
  const items = diffMaps(itemMap(A.st), itemMap(B.st));
  const unpaired = diffMaps(unpairedMap(A.st), unpairedMap(B.st));
  return {
    name,
    input: { path: dir.split(path.sep).slice(-2).join("/"), commit: git(dir, ["rev-parse", "HEAD"]), dirty: (git(dir, ["status", "--porcelain", "--", "."]) || "").length > 0 },
    facts,
    file: { A: metrics(A.st, regexContext), B: metrics(B.st, regexContext) },
    folder: { A: metrics(A.folder), B: metrics(B.folder) },
    L0: { A: A.L0, B: B.L0, AFailed: A.L0Failed, BFailed: B.L0Failed },
    L3: { A: l3From(args.batchA, name), B: l3From(args.batchB, name) },
    deterministic: { A: A.deterministic, B: B.deterministic },
    buildMs: { A: A.buildMs, B: B.buildMs },
    itemDiff: items,
    unpairedDiff: unpaired,
  };
}

const yes = (v) => (v === true ? "✓" : v === false ? "✗" : "—");
const short = (end) => String(end).replace(/^file:/, "").replace(/^external:/, "⟨밖⟩ ");

function markdown(rows, meta) {
  const ts = meta.extractorB["web-tree-sitter"] ? meta.extractorB : meta.extractorA;
  const L = [
    `# code2block 추출기 비교 — A(${meta.extractorA.name}) · B(${meta.extractorB.name})`,
    "",
    `- 생성 ${meta.generatedAt} · 도구 ${meta.tool.repo} ${String(meta.tool.commit).slice(0, 9)}${meta.tool.dirty ? " (커밋 안 한 변경 있음)" : ""} · B ${ts["web-tree-sitter"] ? `web-tree-sitter ${ts["web-tree-sitter"]} · tree-sitter-wasms ${ts["tree-sitter-wasms"]}` : ""}`,
    "- 짝짓기·관계도 규칙은 같은 코드다(추출기만 다르다). 아래 차이의 옳고 그름은 이 도구가 정하지 않는다 — 「판정」 칸은 사람이 채운다.",
    "- 「짝 없는 수신(A 문맥)」 = 짝 없는 수신 중 그 파일에 정규식 판 등록 문맥(receivesMessages)이 있는 것 — 두 추출기를 같은 잣대로 센 보조 지표.",
    "",
    "## 요약(파일 단위)",
    "",
    "| 입력 | 인터페이스 A→B | 아이템 A→B | 의존 A→B | 짝 없음 송신·수신·명령 A → B | 짝 없는 수신(A 문맥) A→B | L0 A·B | L3 A·B | 결정성 A·B | 사실 추출 ms A·B | 구문 오류 파일(B) |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows) {
    const a = r.file.A;
    const b = r.file.B;
    const l3 = (x) => (x && x.file ? yes(x.file.pass) : "—");
    L.push(`| ${r.name} | ${a.interfaces}→${b.interfaces} | ${a.items}→${b.items} | ${a.dependencies}→${b.dependencies} | ${a.unpaired.sends}·${a.unpaired.receives}·${a.unpaired.commands} → ${b.unpaired.sends}·${b.unpaired.receives}·${b.unpaired.commands} | ${a.unpairedReceivesRegexContext}→${b.unpairedReceivesRegexContext} | ${yes(r.L0.A)}·${yes(r.L0.B)} | ${l3(r.L3.A)}·${l3(r.L3.B)} | ${yes(r.deterministic.A)}·${yes(r.deterministic.B)} | ${r.facts.timeMs.a}·${r.facts.timeMs.b} | ${r.facts.syntaxErrorFiles}/${r.facts.files} |`);
  }
  L.push("", "## 폴더 단위", "", "| 입력 | 인터페이스 A→B | 아이템 A→B | 의존 A→B |", "|---|---|---|---|");
  for (const r of rows) L.push(`| ${r.name} | ${r.folder.A.interfaces}→${r.folder.B.interfaces} | ${r.folder.A.items}→${r.folder.B.items} | ${r.folder.A.dependencies}→${r.folder.B.dependencies} |`);
  L.push("", "## 사실 종류별(값@줄 기준)", "", "| 입력 | 종류 | A | B | A 에만 | B 에만 |", "|---|---|---|---|---|---|");
  for (const r of rows) for (const k of KINDS) {
    const x = r.facts.kinds[k];
    if (!x.a && !x.b) continue;
    L.push(`| ${r.name} | ${k} | ${x.a} | ${x.b} | ${x.onlyA.length} | ${x.onlyB.length} |`);
  }
  for (const r of rows) {
    L.push("", `## ${r.name} — 판정할 차이`, "", `아이템 A 에만 ${r.itemDiff.onlyA.length} · B 에만 ${r.itemDiff.onlyB.length} / 짝 없음 A 에만 ${r.unpairedDiff.onlyA.length} · B 에만 ${r.unpairedDiff.onlyB.length}`, "");
    if (r.itemDiff.onlyA.length + r.itemDiff.onlyB.length) {
      L.push("| 쪽 | 채널 | 아이템 | 보내는 쪽 → 받는 쪽 | 근거 | 판정 |", "|---|---|---|---|---|---|");
      for (const [tag, list] of [["A 에만", r.itemDiff.onlyA], ["B 에만", r.itemDiff.onlyB]]) {
        for (const it of list) L.push(`| ${tag} | ${it.channel} | ${it.name} | ${short(it.from)} → ${short(it.to)} | ${it.at || ""} |  |`);
      }
    }
    if (r.unpairedDiff.onlyA.length + r.unpairedDiff.onlyB.length) {
      L.push("", "| 쪽 | 짝 없음 | 이름 | 위치 | 판정 |", "|---|---|---|---|---|");
      for (const [tag, list] of [["A 에만", r.unpairedDiff.onlyA], ["B 에만", r.unpairedDiff.onlyB]]) {
        for (const u of list) L.push(`| ${tag} | ${u.kind} | ${u.name} | ${u.at} |  |`);
      }
    }
  }
  return `${L.join("\n")}\n`;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`[code2block-compare] ${e.message}`);
    console.error("사용: node <스킬>/source2block/scripts/code2block-compare.js --out <폴더> <입력 폴더>... [--a <추출기>] [--b <추출기>] [--batch-a <폴더> --batch-b <폴더>]");
    process.exit(2);
  }
  let ex;
  try {
    ex = { A: await prepareExtractor(args.a), B: await prepareExtractor(args.b), R: await prepareExtractor("regex") };
  } catch (e) {
    console.error(`[code2block-compare] ✗ ${e.message}`);
    process.exit(2);
  }
  const toolRoot = path.resolve(__dirname, "..", "..", "..");
  const meta = {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    tool: {
      repo: path.basename(git(toolRoot, ["remote", "get-url", "origin"]) || toolRoot).replace(/\.git$/, ""),
      path: "skills/source2block",
      commit: git(toolRoot, ["rev-parse", "HEAD"]),
      dirty: (git(toolRoot, ["status", "--porcelain", "--", "skills/source2block"]) || "").length > 0,
    },
    extractorA: ex.A.info,
    extractorB: ex.B.info,
    runtime: { node: process.version, platform: process.platform },
  };
  const outDir = path.resolve(args.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const rows = [];
  const used = new Set();
  for (const raw of args.inputs) {
    const dir = path.resolve(raw);
    let name = path.basename(dir);
    for (let i = 2; used.has(name); i++) name = `${path.basename(dir)}-${i}`;
    used.add(name);
    console.log(`[code2block-compare] ${name} …`);
    rows.push(compareInput(dir, name, ex, args));
  }
  fs.writeFileSync(path.join(outDir, "compare.json"), `${JSON.stringify({ ...meta, rows }, null, 2)}\n`, "utf8");
  const md = markdown(rows, meta);
  fs.writeFileSync(path.join(outDir, "compare.md"), md, "utf8");
  console.log(md.split("\n## 사실 종류별")[0]);
  console.log(`[code2block-compare] → ${path.join(outDir, "compare.md")} · compare.json`);
  const ok = rows.every((r) => r.L0.A && r.L0.B && r.deterministic.A && r.deterministic.B);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(`[code2block-compare] ${e.stack || e.message}`);
  process.exit(1);
});
