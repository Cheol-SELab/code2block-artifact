#!/usr/bin/env node
"use strict";

/*----------------------------------------------------------------------------+-
code2block — 소스 코드 폴더를 SV 블록(.sysml · .selab · 구조층 JSON)으로 바꾼다(헤드리스 실행기)
-+----------------------------------------------------------------------------+-
- 사용(아무 폴더에서 — 보통은 ../run.mjs 가 부른다)
  * node <스킬>/source2block/scripts/code2block.js <입력 폴더> [--out <폴더>] [--view-dir <폴더>] [--meta-dir <폴더>]
        [--workspace-root <폴더>] [--no-workspace-scan] [--enrich [--model <모델>] [--no-reuse]]
        [--folder [--min-items N] [--min-imports N]] [--internal] [--suffix <글자>]
- --extractor: 사실 추출기 tree-sitter(기본, 구문 트리 — 비교군 B) | regex(정규식 — 비교군 A, lib/extractors.js). 구조층 extractor 칸에 남는다
- --internal: (파일 단위) 입력 폴더 안 파일끼리 가져다 쓰기·전역 부르기도 의존(점선)으로 긋는다 — 기본은 긋지 않고 기록에만
- --suffix: 산출 이름 끝에 붙인다(<이름>_sv_<글자>.*) — 같은 입력을 규칙을 바꿔 다시 만들 때 판을 올려 덮지 않는다
- --folder: 블록을 폴더 단위로 접은 개요(<이름>_sv_folder.*). 아이템 N(기본 2)개 미만 인터페이스 · 의존 N(기본 3)건 미만은
  그리지 않고 사이드카 hiddenInterfaces · hiddenDependencies 에 남긴다(lib/coarsen.js)
- --enrich: 1단계(로직) 뒤에 2단계(AI 보강 — 설명 · 아이템 표시 이름 · 연결 후보)를 붙인다
  * Optional enrichment reads only CODE2BLOCK_API_KEY and CODE2BLOCK_API_URL. 키 값은 출력하지 않는다. 모델 기본 gpt-6-sol(바꾸기 --model · CODE2BLOCK_MODEL)
  * 같은 입력이면 <meta-dir>/<이름>_sv.enrich.json 의 이전 결과를 재사용한다(--no-reuse 로 다시 부름)
- 출력 — 결과 폴더에는 .sysml 만, 기록(JSON)은 하위 폴더 meta 에(2026-11-05)
  * <out>/<이름>_sv.sysml · <view-dir>/<이름>_sv.selab · <meta-dir>/<이름>_sv.json (+ --enrich 면 <이름>_sv.enrich.json)
  * --meta-dir 기본 <out>/meta · --view-dir 기본 <out>/view
- 렌더 확인
  * (EX 체크아웃에서) node packages/selab-block-editor/scripts/probe-sysml-render.mjs <out>/<이름>_sv.sysml --strict --png <폴더>
-+----------------------------------------------------------------------------*/

// 출력 언어(--lang ko|en) — 외부 블록 이름 같은 상수가 모듈을 불러올 때 정해지므로 lib 을 부르기 전에 세운다(lib/lang.js).
{
  const i = process.argv.indexOf("--lang");
  if (i >= 0) require("../lib/lang").setLang(String(process.argv[i + 1] || ""));
}

const fs = require("fs");
const path = require("path");
const { convertFolder, convertFolderEnriched } = require("../lib");
const { createGatewayLlm } = require("../lib/llmGateway");
const { prepareExtractor, DEFAULT_EXTRACTOR } = require("../lib/extractors");



function parseArgs(argv) {
  const args = { input: null, outDir: ".", viewDir: null, metaDir: null, workspaceRoot: null, scanWorkspace: false, enrich: false, model: null, reuse: true, unit: "file", minItems: undefined, minImports: undefined, extractor: DEFAULT_EXTRACTOR };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") args.outDir = argv[++i];
    else if (a === "--view-dir") args.viewDir = argv[++i];
    else if (a === "--meta-dir") args.metaDir = argv[++i];
    else if (a === "--workspace-root") args.workspaceRoot = argv[++i];
    else if (a === "--no-workspace-scan") args.scanWorkspace = false;
    else if (a === "--workspace-scan") args.scanWorkspace = true; // 다른 패키지 명령 훑기(기본 끔, 2026-11-17)
    else if (a === "--enrich") args.enrich = true;
    else if (a === "--model") args.model = argv[++i];
    else if (a === "--no-reuse") args.reuse = false;
    else if (a === "--folder") args.unit = "folder";
    else if (a === "--subsystem") args.unit = "subsystem";
    else if (a === "--policy") args.policy = argv[++i];
    else if (a === "--no-policy") args.policy = false;
    else if (a === "--internal") args.internal = true;
    else if (a === "--extractor") args.extractor = argv[++i];
    else if (a === "--suffix") args.suffix = argv[++i];
    else if (a === "--lang") args.lang = argv[++i]; // 맨 위에서 이미 적용했다 — 여기서는 인자만 넘긴다
    else if (a === "--min-items") args.minItems = Number(argv[++i]);
    else if (a === "--min-imports") args.minImports = Number(argv[++i]);
    else if (!args.input) args.input = a;
    else throw new Error(`알 수 없는 인자: ${a}`);
  }
  if (!args.input) throw new Error("입력 폴더가 필요합니다.");
  return args;
}

// 게이트웨이 키와 주소를 찾는다. 어디서 찾았는지(via)만 알리고 값은 내보내지 않는다.
function resolveGatewayAuth() {
  const apiKey = process.env.CODE2BLOCK_API_KEY;
  const baseUrl = process.env.CODE2BLOCK_API_URL;
  return apiKey && baseUrl ? { apiKey, baseUrl, via: "explicit CODE2BLOCK environment variables" } : null;
}

function printSummary(structure, files) {
  const side = structure.sidecar;
  const items = structure.interfaces.reduce((n, i) => n + i.items.length, 0);
  console.log(`[code2block] ${structure.input.path} · 추출기 ${structure.extractor ? structure.extractor.name : "regex"}`);
  console.log(`  블록 ${structure.blocks.length} · 폴더 ${structure.folders.length} · 외부 블록 ${structure.externals.length}`);
  console.log(`  인터페이스 ${structure.interfaces.length}(아이템 ${items}) · 의존 ${structure.dependencies.length}`);
  if (structure.internalDependencies) {
    const st = side.internalDependencyStats;
    console.log(`  폴더 안 의존 ${st.pairs}(파일 쌍) · 못 푼 별칭 import ${st.unresolvedImports}`);
  }
  if (structure.unit === "subsystem") {
    const c = structure.relationSummary.counts;
    console.log(`  서브시스템 관계도 — 보이는 선 ${c.shown}(의존 — 가져다 쓰기 ${c.byKind.import} · 전역 ${c.byKind.global} · 밖 패키지 ${c.byKind.package} / 인터페이스 — 명령 ${c.byKind.command} · 메시지 ${c.byKind.msg} · 이벤트 ${c.byKind.event}) · 숨긴 선 ${c.hidden}(폭 ${2} 이하) · 빨강 ${c.red}(순환 ${c.cycles}개)${structure.relationSummary.cycleSearchTruncated ? " · ⚠️ 순환 찾기 상한에서 멈춤" : ""}`);
    console.log(`  머리줄: ${structure.relationSummary.header}`);
  }
  if (structure.unit === "folder") {
    console.log(`  폴더 단위 개요 — 숨긴 인터페이스 ${side.hiddenInterfaces.length} · 숨긴 의존 ${side.hiddenDependencies.length} · 뺀 외부 블록 ${side.hiddenExternals.length} · 못 푼 내부 import ${side.unresolvedInternalImports.length}`);
  }
  console.log(`  사이드카: 짝 없는 송신 ${side.unpairedSends.length} · 짝 없는 수신 ${side.unpairedReceives.length} · 상대 모를 명령 ${side.unresolvedCommands.length} · 폴더 안 명령 ${side.internalCommands.length} · 라이브러리 ${side.libraries.length}`);
  if (side.collectExcluded) {
    const ce = side.collectExcluded;
    const why = Object.entries(ce.files).map(([k, v]) => `${k} ${v}`).concat(ce.dirs.filter((d) => d.sourceFiles).map((d) => `${d.path}/ ${d.sourceFiles}`));
    console.log(`  수집 제외: 소스 파일 ${ce.total}${why.length ? ` (${why.slice(0, 6).join(" · ")}${why.length > 6 ? " …" : ""})` : ""}${ce.dirs.some((d) => d.sourceFiles === null) ? " · 안을 세지 않은 폴더 " + ce.dirs.filter((d) => d.sourceFiles === null).length : ""}`);
  }
  // 구문 오류 — 추출기가 셀 때(parseIssues 칸이 있을 때)만 낸다. 오류가 난 파일의 사실은 덜 뽑혔을 수 있다
  const issues = side.parseIssues;
  if (issues && (issues.length > 0 || structure.extractor?.name === "tree-sitter")) {
    const shown = issues.slice(0, 5).map((p) => `${p.path}(${p.syntaxErrors})`).join(" · ");
    console.log(`  구문 오류 파일 ${issues.length}${issues.length ? ` — 그 파일의 사실은 덜 뽑혔을 수 있다: ${shown}${issues.length > 5 ? ` 외 ${issues.length - 5}` : ""}` : ""}`);
  }
  for (const f of Object.values(files)) console.log(`  → ${f}`);
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`[code2block] ${e.message}`);
    console.error("사용: node scripts/code2block.js <입력 폴더> [--out <폴더>] [--view-dir <폴더>] [--meta-dir <폴더>] [--workspace-root <폴더>] [--no-workspace-scan] [--enrich [--model <모델>] [--no-reuse]] [--folder [--min-items N] [--min-imports N]] [--subsystem] [--extractor tree-sitter|regex] [--lang ko|en]");
    process.exit(2);
  }
  const common = {
    outDir: args.outDir,
    viewDir: args.viewDir,
    metaDir: args.metaDir,
    workspaceRoot: args.workspaceRoot || args.outDir,
    scanWorkspace: args.scanWorkspace,
    unit: args.unit,
    internal: Boolean(args.internal),
    suffix: args.suffix || null,
    minItems: args.minItems,
    minImports: args.minImports,
    ...(args.policy !== undefined ? { policy: args.policy } : {}),
    extractor: args.extractor,
  };
  try {
    await prepareExtractor(args.extractor);
  } catch (e) {
    console.error(`[code2block] ✗ ${e.message}`);
    process.exit(2);
  }
  if (!args.enrich) {
    const { structure, files } = convertFolder(path.resolve(args.input), common);
    printSummary(structure, files);
    return;
  }
  const auth = resolveGatewayAuth();
  if (!auth) {
    console.error("[code2block] Optional enrichment requires CODE2BLOCK_API_KEY and CODE2BLOCK_API_URL.");
    process.exit(2);
  }
  const model = args.model || process.env.CODE2BLOCK_MODEL || "gpt-6-sol";
  const llm = createGatewayLlm({ baseUrl: auth.baseUrl, apiKey: auth.apiKey, model });
  console.log(`[code2block] 2단계 AI 보강 — 모델 ${model} · 키 출처 ${auth.via}`);
  const started = Date.now();
  const { structure, record, reused, files } = await convertFolderEnriched(path.resolve(args.input), { ...common, llm, model, reuse: args.reuse });
  printSummary(structure, files);
  const e = record.enrichment;
  const mem = record.memory;
  const how = reused ? "이전 결과 재사용"
    : mem && !record.attempts.length ? `기억에서 전부(블록 ${mem.blocksRemembered} · 선 ${mem.linesRemembered}) — AI 안 부름`
      : `새로 생성 ${((Date.now() - started) / 1000).toFixed(1)}초 · 시도 ${record.attempts.length}회${mem ? ` · 기억 블록 ${mem.blocksRemembered} · 선 ${mem.linesRemembered} / 물음 블록 ${mem.blocksAsked} · 선 ${mem.linesAsked}` : ""}`;
  if (structure.unit === "subsystem") {
    const s = structure.relationSummary.enrichment;
    const c = structure.relationSummary.counts;
    console.log(`  관계도 보강: ${how} · 책임 ${e.blocks.filter((b) => b.responsibility).length}/${structure.blocks.length} · 선 목적 ${e.lines.filter((l) => l.purpose).length}/${e.lines.length}(그중 넓은 선 ${c.wide} 은 대표 용도 2~3개) · 검토 필요 ${s.review} · 답 없음 ${s.blank}`);
  } else {
    console.log(`  보강: ${how} · 설명 ${e.blocks.length}/${structure.blocks.length} · 표시 이름 ${e.items.length} · 연결 후보 ${e.candidates.length}`);
  }
  if (record.remainingErrors.length) console.log(`  ⚠ 남은 위반 ${record.remainingErrors.length}건: ${record.remainingErrors.slice(0, 3).join(" / ")}`);
}

main().catch((e) => {
  console.error(`[code2block] 실패: ${e.message}`);
  process.exit(1);
});
