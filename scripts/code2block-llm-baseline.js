#!/usr/bin/env node
"use strict";
/*----------------------------------------------------------------------------+-
[code2block-llm-baseline] RQ3 기준선 — LLM 이 소스 코드에서 SysML v2 블록 다이어그램을 직접 쓴다(연구용, 게이트 아님)
-+----------------------------------------------------------------------------+-
- 무엇과 비교하나: 이 스킬은 「결정적 사실 추출 → 구조층 계약 → 렌더러」로 .sysml 을 쓴다. 기준선은 같은 입력(같은 수집 규칙
  lib/collect.js 의 파일 목록)과 같은 관계 정의를 LLM 에 주고 .sysml 을 **직접** 쓰게 한다. 결과는 같은 검증 층(L1·L2·L3)과
  RQ2 정답으로 잰다.
- 두 방식(입력 크기에 따라 — 비교 조건으로 출처에 남긴다)
  * single  — 소스 전부를 한 번에 넣고 .sysml 을 바로 쓰게 한다(직접 생성의 원형). 문맥에 들어가는 패키지만.
  * chunked — 파일 묶음(--chunk-tokens)마다 LLM 이 교환 사실(JSON)을 뽑고, 마지막 한 번에 LLM 이 그 사실만 보고 .sysml 을 쓴다.
    짝짓기·블록 묶기·렌더 모두 LLM 몫이다(이 스킬의 구조층·렌더러를 쓰지 않는다).
  * facts   — (나) 같은 사실 표: 이 스킬의 사실 추출기(tree-sitter)가 낸 파일별 사실과 작업 공간 명령 등록표(구조층이 받는 것과 같은
    입력)를 LLM 에 주고, 짝짓기와 .sysml 쓰기만 LLM 이 한다. (다) 제안 방법(구조층 계약 + 결정적 렌더러)과의 차이가
    계약·렌더러 자체의 효과다. 입력 폴더는 작업 공간 안에 있어야 다른 패키지 명령 등록을 훑는다.
- 블록: --unit file = 파일마다 하나 · --unit folder = 소스가 든 폴더마다 하나(경로만으로 정한다 — 이 스킬의 폴더 묶기 결과를 주지 않는다).
- 프롬프트 출처: EX selab-ai-engine-core `src/sysml-sv/prompts.ts` SV_DERIVATION_DIRECTIVE 의 규칙(근거 인용 · 지어내기 금지 · 블록/연결)을
  소스 코드용으로 옮기고, 관계 정의는 RQ2 정답 작성지침 3절과 같게 했다(2026-11-17).
- LLM 호출: 로그인된 `claude -p`(도구 끔 · 설정·훅 끔 `--setting-sources ""` · 세션 저장 안 함). 모델 --model(기본 claude-sonnet-5-5).
  ⚠ 소스 원문이 Anthropic API 로 나간다 — 사용자 승인(2026-11-17 「2번 진행」) 아래에서만 돌린다.
- 사용
  node <스킬>/source2block/scripts/code2block-llm-baseline.js <입력 폴더> --out <폴더> [--unit file|folder] [--mode auto|single|chunked]
       [--model claude-sonnet-5-5] [--chunk-tokens 100000] [--single-limit 700000] [--dry-run] [--probe]
  --dry-run 은 LLM 을 부르지 않고 묶음·토큰 어림만 낸다. --probe 는 결과 .sysml 에 L1·L2·L3 를 돌린다(EX 필요).
- 산출: <out>/<이름>_llm_<unit>.sysml · <out>/run.json(조건·호출별 토큰·비용·시간) · <out>/raw/*(LLM 응답 원문) · (--probe) <out>/validation.json
-+----------------------------------------------------------------------------*/
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { collectSources } = require("../lib/collect");

const TOKENS_PER_CHAR = 1 / 3.2; // 어림(코드·한글 섞임)

function parseArgs(argv) {
  const o = { input: null, out: null, unit: "file", mode: "auto", model: "claude-sonnet-5-5", chunkTokens: 100000, singleLimit: 700000, dryRun: false, probe: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") o.out = argv[++i];
    else if (a === "--unit") o.unit = argv[++i];
    else if (a === "--mode") o.mode = argv[++i];
    else if (a === "--model") o.model = argv[++i];
    else if (a === "--chunk-tokens") o.chunkTokens = Number(argv[++i]);
    else if (a === "--single-limit") o.singleLimit = Number(argv[++i]);
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--probe") o.probe = true;
    else if (a === "--workspace-scan") o.workspaceScan = true;
    else if (!o.input) o.input = a;
    else throw new Error(`알 수 없는 인자: ${a}`);
  }
  if (!o.input || !o.out) throw new Error("사용법: code2block-llm-baseline.js <입력 폴더> --out <폴더> [--unit file|folder] [--mode auto|single|chunked] [--dry-run] [--probe]");
  if (!["file", "folder"].includes(o.unit)) throw new Error("--unit 은 file | folder");
  if (!["auto", "single", "chunked", "facts"].includes(o.mode)) throw new Error("--mode 는 auto | single | chunked | facts");
  return o;
}

// ── 프롬프트 ──
const RELATION_SPEC = `RELATIONS TO FIND (only these three channels; a relation must happen when the product runs and cross a process or package boundary):
1. Webview message — between an extension-host file (Node, uses the "vscode" API) and a webview-side file (browser script, or a webview script embedded in an HTML string inside a host file — that host file is then the webview-side block). From = the file that sets the message "type" value and sends it (postMessage / post, including optional chaining like ns.Editor?.post?.({type:'x'})); To = the file that actually handles that type (if (msg.type === 'x'), switch (msg.type) { case 'x': }, inside a function that receives messages). Item name = the type value. Same-side pairs (webview↔webview, host↔host) are NOT relations. A relay that forwards every message without looking at type is not the handler.
2. VS Code command — a file calls vscode.commands.executeCommand('id') (or with a constant) for a command registered by ANOTHER package or by VS Code itself (built-in commands, auto-generated "<viewId>.focus"): From = the calling file, To = external block named after the registering package or "VS Code 호스트". Also a command registered in this package and called by another package: From = external block of the caller, To = the registering file. Commands registered and called inside the same package are NOT relations.
3. VS Code event — subscription to vscode.workspace / window / languages / debug / tasks / extensions / commands events (onDid… / onWill…) or workspace.createFileSystemWatcher: From = external "VS Code 호스트", To = the subscribing file. Events of a single created object (panel.onDidDispose, webview.onDidReceiveMessage, watcher.onDidChange) are NOT included.
Do NOT include: test or dev-harness code (folders dev-harness, tests, judge, *.selfcheck.*), code inside string literals or comments, ".type" comparisons on values that are not received messages (model items, payloads, notifications), file imports and package dependencies.`;

const SYSML_DIALECT = `OUTPUT DIALECT (SysML v2 text, exactly this shape; names in single quotes):
package 'Code-to-<package>' {
    package '<package>' {
        #Component
        part '<block name>' {
            doc /* one-line role of this block */
            port Port { }
            port Port_1 { }
        }
    }
    #Component
    part 'VS Code 호스트' {
        port Port { }
    }
    interface Interface connect '<package>'::'<block A>'.Port to 'VS Code 호스트'.Port;
    flow of '<item name>' from '<package>'::'<block A>'.Port to 'VS Code 호스트'.Port; // evidence: <path>:<line>
}
- One "#Component part" per given block (use exactly the given block names; nest folder paths as packages if you like, but keep the given names). One external "#Component part" per other package or 'VS Code 호스트', declared at the top level.
- One "interface … connect" per (channel, pair of blocks); give each interface its own port on each end (Port, Port_1, …).
- One "flow of '<item>' from … to …;" per relation, using that interface's ports, with the direction of the relation, followed by "// evidence: <path>:<line>" pointing at the sending/calling/subscribing line.
- No other element kinds (no action, connection with a body, attribute values, item def). Plain SysML v2 text only.`;

const SYSTEM_SINGLE = `You are a systems engineer turning a software package into a SysML v2 system-view (SV) block diagram. You read the whole source and write the .sysml directly.
RULES
R1. Every flow must be grounded in the given source: the evidence comment must name a real path:line where the send / call / subscription happens, and the other end must really exist in the code (or be another package / VS Code).
R2. Do not invent blocks, items or relations. If you cannot find the counterpart, leave the relation out.
R3. Blocks are exactly the given list (plus external blocks for other packages and 'VS Code 호스트').
R4. Output only one \`\`\`sysml fenced block with the complete model, nothing else.
${RELATION_SPEC}
${SYSML_DIALECT}`;

const SYSTEM_EXTRACT = `You read one chunk of a software package's source and list every exchange that may cross a process or package boundary, as raw facts. Another step will pair them.
${RELATION_SPEC}
Report facts, not pairs: each send of a message type, each handling of a message type (with the handler's file:line), each executeCommand call, each registerCommand, each event subscription. Mark test/dev-harness code as such instead of dropping it silently.
OUTPUT: one \`\`\`json fenced block: {"facts":[{"channel":"webview-message|command|event","role":"send|handle|execute|register|subscribe","name":"<type value / command id / namespace.event>","file":"<path>","line":<n>,"side":"host|webview|unknown","test":false,"quote":"<the exact source line, trimmed, max 120 chars>"}]}. Copy quotes verbatim. No prose.`;

const SYSTEM_ASSEMBLE = `You are a systems engineer turning a software package into a SysML v2 system-view (SV) block diagram. Earlier steps read the source in chunks and listed raw exchange facts (sends, handlers, command calls/registrations, event subscriptions). You now pair them and write the .sysml directly. You do not see the source again.
RULES
R1. Pair a send with a handler of the same message type only across host ↔ webview sides. Pair executeCommand with a registration in another package or VS Code built-ins; a command registered and called inside this package is not a relation.
R2. Do not invent facts. Leave out what has no counterpart. Drop facts marked test.
R3. Blocks are exactly the given list (map each fact's file to the block that contains it), plus external blocks for other packages and 'VS Code 호스트'.
R4. Output only one \`\`\`sysml fenced block with the complete model, nothing else.
${RELATION_SPEC}
${SYSML_DIALECT}`;

const SYSTEM_FACTS = `You are a systems engineer turning a software package into a SysML v2 system-view (SV) block diagram. A deterministic static extractor already read every file and produced a FACT TABLE (sends, message handlers, command calls/registrations, event subscriptions, which files use the "vscode" API, which webview scripts are embedded in HTML strings) plus a WORKSPACE COMMAND REGISTRY (which other package registers a command this package calls, and which other packages call commands registered here). You now pair the facts and write the .sysml directly. You do not see the source.
RULES
R1. Pair a send with a handler of the same message type only across host ↔ webview sides (a file that uses the vscode API is host side; browser scripts and HTML-embedded scripts are webview side). A handler row marked ctx=no is a .type comparison outside a known message handler — use it only if nothing better exists.
R2. A command call becomes a relation only if the registry names another package (To = that package) or it is a VS Code built-in (To = 'VS Code 호스트'); registered and called inside this package is not a relation. A command registered here and called by another package: From = that package, To = the registering file.
R3. Do not invent facts or blocks. Blocks are exactly the given list, plus external blocks for other packages and 'VS Code 호스트'.
R4. Output only one \`\`\`sysml fenced block with the complete model, nothing else.
${RELATION_SPEC}
${SYSML_DIALECT}`;

// 사실 표(같은 입력) — 이 스킬의 추출기 사실 + 작업 공간 명령 등록표
async function factTable(input, files, texts, scanWorkspace = false) {
  const { prepareExtractor } = require("../lib/extractors");
  const { scanWorkspaceCommands } = require("../lib/structure");
  const { findRepoRoot, listWorkspacePackages } = require("../lib/workspace");
  const ext = await prepareExtractor("tree-sitter");
  const rows = [];
  const executedHere = new Set(), registeredHere = new Map();
  for (const f of files) {
    const fx = ext.extractFacts(texts.get(f), f);
    if (fx.imports.some((i) => i.value === "vscode")) rows.push(["file", "uses-vscode", "", f]);
    for (const x of fx.sends) rows.push(["webview-message", "send", x.value, `${f}:${x.line}`]);
    for (const x of fx.receives) rows.push(["webview-message", "handle", x.value, `${f}:${x.line}`, fx.receivesMessages ? "ctx=yes" : "ctx=no"]);
    const em = fx.embeddedWebview;
    if (em) {
      for (const x of em.sends) rows.push(["webview-message", "send", x.value, `${f}:${x.line}`, "embedded-webview"]);
      for (const x of em.receives) rows.push(["webview-message", "handle", x.value, `${f}:${x.line}`, "embedded-webview"]);
    }
    for (const x of fx.commandsExecuted) { rows.push(["command", "execute", x.value, `${f}:${x.line}`]); executedHere.add(x.value); }
    for (const x of fx.commandsRegistered) { rows.push(["command", "register", x.value, `${f}:${x.line}`]); registeredHere.set(x.value, f); }
    for (const x of fx.hostEvents) rows.push(["event", "subscribe", x.value, `${f}:${x.line}`]);
  }
  // 범위 원칙(2026-11-17): 기본은 입력 패키지 하나 — 다른 패키지 명령 등록표는 --workspace-scan 일 때만
  const repoRoot = scanWorkspace ? findRepoRoot(input) : null;
  const registry = [];
  if (repoRoot) {
    const scan = scanWorkspaceCommands(listWorkspacePackages(repoRoot), path.resolve(input), ext);
    for (const c of [...executedHere].sort()) if (scan.registeredBy.has(c)) registry.push(["registered-by", c, scan.registeredBy.get(c)]);
    for (const [c, f] of [...registeredHere.entries()].sort()) if (scan.executedBy.has(c)) registry.push(["called-by", c, [...scan.executedBy.get(c)].join(","), f]);
  }
  return { rows, registry, extractor: ext.info, workspace: !!repoRoot };
}

// ── 입력 ──
function numbered(text) {
  return text.split(/\r?\n/).map((l, i) => `${i + 1}| ${l}`).join("\n");
}
function blocksOf(files, unit) {
  if (unit === "file") return files.map((f) => ({ name: f, files: [f] }));
  const byDir = new Map();
  for (const f of files) {
    const d = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "(root)";
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(f);
  }
  return [...byDir.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, fs2]) => ({ name: d, files: fs2 }));
}
function blockList(blocks) {
  return blocks.map((b) => (b.files.length === 1 && b.name === b.files[0] ? `- '${b.name}'` : `- '${b.name}' (files: ${b.files.map((f) => f.split("/").pop()).join(", ")})`)).join("\n");
}
function chunksOf(files, texts, limitTokens) {
  const chunks = [];
  let cur = [], size = 0;
  const push = () => { if (cur.length) chunks.push(cur); cur = []; size = 0; };
  for (const f of files) {
    const t = texts.get(f);
    const tok = t.length * TOKENS_PER_CHAR;
    if (tok > limitTokens) {
      // 큰 파일 하나는 줄 범위로 쪼갠다(줄 번호는 원래 파일 기준 그대로)
      push();
      const lines = t.split(/\r?\n/);
      const per = Math.max(200, Math.floor(lines.length * (limitTokens / tok)));
      for (let a = 0; a < lines.length; a += per) chunks.push([{ file: f, from: a + 1, to: Math.min(lines.length, a + per) }]);
      continue;
    }
    if (size + tok > limitTokens) push();
    cur.push({ file: f });
    size += tok;
  }
  push();
  return chunks;
}
function chunkText(chunk, texts) {
  return chunk.map((c) => {
    const lines = texts.get(c.file).split(/\r?\n/);
    const a = c.from || 1, b = c.to || lines.length;
    const body = lines.slice(a - 1, b).map((l, i) => `${a + i}| ${l}`).join("\n");
    return `===== FILE: ${c.file}${c.from ? ` (lines ${a}-${b} of ${lines.length})` : ""} =====\n${body}`;
  }).join("\n\n");
}

// ── LLM 호출 ──
function callClaude(system, user, model, tag, rawDir) {
  const t0 = Date.now();
  const r = spawnSync("claude", ["-p", "--setting-sources", "", "--model", model, "--tools", "", "--system-prompt", system, "--no-session-persistence", "--output-format", "json"],
    { input: user, encoding: "utf8", maxBuffer: 256 << 20, timeout: 45 * 60 * 1000, windowsHide: true });
  const ms = Date.now() - t0;
  if (r.error) throw new Error(`${tag}: claude 실행 실패 — ${r.error.message}`);
  let j;
  try { j = JSON.parse(r.stdout); } catch { throw new Error(`${tag}: claude 응답을 못 읽음 — ${String(r.stdout || r.stderr).slice(0, 300)}`); }
  fs.writeFileSync(path.join(rawDir, `${tag}.txt`), String(j.result || ""), "utf8");
  if (j.is_error) throw new Error(`${tag}: claude 오류 — ${String(j.result).slice(0, 300)}`);
  const u = j.usage || {};
  return { text: String(j.result || ""), meta: { tag, ms, costUsd: j.total_cost_usd, inputTokens: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), outputTokens: u.output_tokens || 0, stop: j.stop_reason } };
}
const fenced = (text, lang) => {
  const m = text.match(new RegExp("```" + lang + "\\s*\\n([\\s\\S]*?)```"));
  return m ? m[1] : null;
};

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const input = path.resolve(o.input);
  const name = path.basename(input);
  const outDir = path.resolve(o.out);
  const rawDir = path.join(outDir, "raw");
  fs.mkdirSync(rawDir, { recursive: true });
  const { files } = collectSources(input);
  const texts = new Map(files.map((f) => [f, fs.readFileSync(path.join(input, f), "utf8")]));
  const totalTok = Math.round([...texts.values()].reduce((n, t) => n + t.length, 0) * TOKENS_PER_CHAR);
  const blocks = blocksOf(files, o.unit);
  const mode = o.mode === "auto" ? (totalTok <= o.singleLimit ? "single" : "chunked") : o.mode;
  const promptFor = mode === "facts" ? SYSTEM_FACTS : null;
  const chunks = mode === "chunked" ? chunksOf(files, texts, o.chunkTokens) : [];
  const run = {
    schema: "code-sv-llm-baseline-v0.1", generatedAt: new Date().toISOString(), input: name, unit: o.unit, mode, model: o.model,
    files: files.length, blocks: blocks.length, sourceTokensEstimate: totalTok, chunks: chunks.length, chunkTokens: mode === "chunked" ? o.chunkTokens : null,
    promptSha256: crypto.createHash("sha256").update(promptFor || (SYSTEM_SINGLE + SYSTEM_EXTRACT + SYSTEM_ASSEMBLE)).digest("hex").slice(0, 16),
    calls: [],
  };
  console.log(`[llm-baseline] ${name} · ${o.unit} 단위 · ${mode} · 파일 ${files.length} · 블록 ${blocks.length} · 소스 약 ${Math.round(totalTok / 1000)}천 토큰${mode === "chunked" ? ` · 묶음 ${chunks.length}` : ""}`);
  if (o.dryRun) { fs.writeFileSync(path.join(outDir, "run.json"), JSON.stringify({ ...run, dryRun: true }, null, 1)); return; }

  let sysmlText;
  if (mode === "facts") {
    const ft = await factTable(input, files, texts, o.workspaceScan);
    run.factTable = { rows: ft.rows.length, registry: ft.registry.length, extractor: ft.extractor, workspaceScanned: ft.workspace };
    fs.writeFileSync(path.join(outDir, "fact-table.tsv"), [...ft.rows, ...ft.registry.map((r) => ["registry", ...r])].map((r) => r.join("\t")).join("\n"));
    const user = `PACKAGE: ${name}\nBLOCKS (${blocks.length}):\n${blockList(blocks)}\n\nFACT TABLE (channel\trole\tname\tfile:line\tnote), ${ft.rows.length} rows:\n${ft.rows.map((r) => r.join("\t")).join("\n")}\n\nWORKSPACE COMMAND REGISTRY, ${ft.registry.length} rows:\n${ft.registry.map((r) => r.join("\t")).join("\n") || "(none)"}`;
    const r = callClaude(SYSTEM_FACTS, user, o.model, "facts", rawDir);
    run.calls.push(r.meta);
    sysmlText = fenced(r.text, "sysml");
  } else if (mode === "single") {
    const user = `PACKAGE: ${name}\nBLOCKS (${blocks.length}):\n${blockList(blocks)}\n\nSOURCE (every file, with line numbers):\n\n${files.map((f) => `===== FILE: ${f} =====\n${numbered(texts.get(f))}`).join("\n\n")}`;
    const r = callClaude(SYSTEM_SINGLE, user, o.model, "single", rawDir);
    run.calls.push(r.meta);
    sysmlText = fenced(r.text, "sysml");
  } else {
    const facts = [];
    for (let i = 0; i < chunks.length; i++) {
      const tag = `extract-${String(i + 1).padStart(3, "0")}`;
      const user = `PACKAGE: ${name}\nCHUNK ${i + 1} of ${chunks.length}\n\n${chunkText(chunks[i], texts)}`;
      let r;
      try { r = callClaude(SYSTEM_EXTRACT, user, o.model, tag, rawDir); }
      catch (e) { console.error(`[llm-baseline] ${e.message}`); run.calls.push({ tag, error: e.message }); continue; }
      run.calls.push(r.meta);
      const js = fenced(r.text, "json");
      try { const got = JSON.parse(js || "{}").facts || []; facts.push(...got); console.log(`[llm-baseline] ${tag} 사실 ${got.length} · ${Math.round(r.meta.ms / 1000)}초`); }
      catch { run.calls[run.calls.length - 1].parseError = true; console.error(`[llm-baseline] ${tag} JSON 을 못 읽음`); }
    }
    fs.writeFileSync(path.join(outDir, "facts.json"), JSON.stringify(facts, null, 1));
    const compact = facts.map((f) => [f.channel, f.role, f.name, `${f.file}:${f.line}`, f.side, f.test ? "test" : ""].join("\t")).join("\n");
    const user = `PACKAGE: ${name}\nBLOCKS (${blocks.length}):\n${blockList(blocks)}\n\nFACTS (channel\trole\tname\tfile:line\tside\ttest), ${facts.length} rows:\n${compact}`;
    const r = callClaude(SYSTEM_ASSEMBLE, user, o.model, "assemble", rawDir);
    run.calls.push(r.meta);
    sysmlText = fenced(r.text, "sysml");
  }
  run.totals = {
    calls: run.calls.length, failed: run.calls.filter((c) => c.error).length,
    inputTokens: run.calls.reduce((n, c) => n + (c.inputTokens || 0), 0), outputTokens: run.calls.reduce((n, c) => n + (c.outputTokens || 0), 0),
    costUsd: Number(run.calls.reduce((n, c) => n + (c.costUsd || 0), 0).toFixed(4)), seconds: Math.round(run.calls.reduce((n, c) => n + (c.ms || 0), 0) / 1000),
  };
  const sysmlFile = path.join(outDir, `${name}_llm_${o.unit}.sysml`);
  if (sysmlText) fs.writeFileSync(sysmlFile, sysmlText, "utf8");
  run.sysml = sysmlText ? path.basename(sysmlFile) : null;
  run.sysmlStats = sysmlText ? {
    parts: (sysmlText.match(/^\s*part\s/gm) || []).length,
    interfaces: (sysmlText.match(/^\s*interface\s/gm) || []).length,
    flows: (sysmlText.match(/^\s*flow of\s/gm) || []).length,
    evidenceComments: (sysmlText.match(/\/\/\s*evidence:/g) || []).length,
  } : null;
  if (!sysmlText) console.error("[llm-baseline] 응답에 ```sysml 블록이 없다 — raw/ 를 보라");

  if (o.probe && sysmlText) {
    const batch = require("./code2block-batch");
    const pngDir = path.join(outDir, "png");
    fs.mkdirSync(pngDir, { recursive: true });
    const p = batch.runProbe(sysmlFile, pngDir);
    const l2 = await batch.runL2(sysmlFile, {});
    run.validation = { L1: p.L1, L3: { lost: p.lost, screenBlocks: p.screenBlocks, edges: p.edges, lostRelations: p.lostRelations, pageErrors: p.pageErrors }, L2: { pass: l2.pass, relations: l2.relations, dropped: l2.droppedRelations, droppedNodes: l2.droppedNodes, error: l2.error || null }, exitCode: p.exitCode };
  }
  fs.writeFileSync(path.join(outDir, "run.json"), JSON.stringify(run, null, 1));
  console.log(`[llm-baseline] 끝 · 호출 ${run.totals.calls}(실패 ${run.totals.failed}) · 입력 ${run.totals.inputTokens} · 출력 ${run.totals.outputTokens} 토큰 · $${run.totals.costUsd} · ${run.totals.seconds}초 · ${run.sysmlStats ? JSON.stringify(run.sysmlStats) : "sysml 없음"}`);
}

if (require.main === module) {
  main().catch((e) => { console.error(`[llm-baseline] 실패: ${e.message}`); process.exit(1); });
}
module.exports = { blocksOf, chunksOf, chunkText, fenced, factTable, SYSTEM_SINGLE, SYSTEM_EXTRACT, SYSTEM_ASSEMBLE, SYSTEM_FACTS };
