#!/usr/bin/env node
"use strict";

/*----------------------------------------------------------------------------+-
test-code2block — 소스 코드 → SV 블록 변환(1단계 로직 · 구조층) 게이트
-+----------------------------------------------------------------------------+-
- 무엇을 잠그나
  * 파일 = 블록, 폴더 = package (결정 M1)
  * 선은 웹뷰 메시지 · VS Code 명령/이벤트 · 폴더 밖 패키지 의존에만(결정 M2), 파일 사이 import 는 사이드카
  * 폴더 밖 패키지 의존은 최상위 폴더 → 외부 블록 하나로 모은다(2026-11-02 변형 C), 파일 단위는 사이드카
  * 주석 속 코드는 사실이 아니다
  * 짝짓기 보강(2026-11-03, [5c]) — 보내기 래퍼(postEditorMessage · ns.Editor.post)도 보내기 · 메시지는 확장 쪽 ↔ 웹뷰 쪽만 ·
    명령 제공자 근거 = 문자열 registerCommand → package.json 선언 → 상수 등록 → 언어 서버 ExecuteCommandOptions.
    계기: 블록 에디터 실측에서 ready·render-complete 와 selab.ast.applyChanges(블록 편집 경로)가 선에서 빠졌다
  * 폴더 단위 개요(2026-11-03, [5d] · coarsen.js) — 블록 = 파일이 든 폴더(최상위 폴더 직속 파일은 「<폴더> 직속」 part) ·
    아이템 2개 미만 인터페이스 · import 3건 미만 의존은 사이드카 · 선이 안 남은 외부 블록은 뺀다 · 입력 구조층 불변.
    계기: 블록 에디터 패키지가 파일 141 개 중 선 닿는 것 19 개, 선 36 개 중 23 개가 아이템 1 개짜리였다
  * 전역 이름 공간(2026-11-03, [5e]) — ns.경로 사용을 그 경로를 한 파일만 정의한 주인에 잇는다(별칭 포함 · 묶음 초기화 제외 ·
    주석 속 정의 제외) · 확장이 HTML 에 심은 전역은 injectedGlobals · 파일 단위 그림은 선 불변, 폴더 단위 개요에서 의존이 된다
  * 검증 L0 · 정답 대조(2026-11-05, [6] · validate.js · evaluate.js) — 정상 구조층(파일·폴더 단위)은 C1~C8 통과 ·
    없는 끝 C3 · 방향 틀린 아이템 C4 · 파일 밖 줄 C7 · 고아 외부 블록 C8 · inputDir 없으면 건너뜀을 기록 ·
    정답 대조는 끝 순서 무관 · 엄격(채널+끝 쌍)/느슨(끝 쌍) · 정답 두 벌 F1 대칭 · 폴더 단위는 대조 대상 아님
  * 산출 배치(2026-11-05, [7]) — 결과 폴더에는 .sysml 만 · 구조층 JSON 과 AI 기록은 meta/ · AI 재사용도 meta/ 에서
  * 폴더 안 의존(2026-11-05, [8] · internal.js · --internal) — 기본은 안 긋는다 · 켜면 쓰는 파일 → 쓰이는 파일 의존 ·
    인터페이스·블록 불변 · L0 통과 · 폴더 단위에는 안 씀 · --suffix 로 판 이름
  * 같은 입력이면 같은 구조층 · 같은 .sysml (결정 D12 — 구조층은 결정적)
  * 렌더 형식: 블록 에디터 UI 문법, 본문 있는 connection 없음(결정 D1)
  * 2단계 AI 보강(가짜 LLM — 실제 호출 없음): 요청에 소스 원문 없음 · 구조층에 없는 ID 거부 ·
    표시 이름 겹침 거부 · 보강 뒤 구조 개수 불변 · 후보는 사이드카에만 · 렌더는 표시 이름 · 형식 오류 1회 재시도 ·
    같은 입력 재사용 / 모델이 바뀌면 다시 부름(결정 D12)
- 범위 밖
  * 실제 모델의 응답 품질(설명이 맞는가) — 사람이 판정한다(계획서 §8.3 기준표)
  * 블록 에디터 렌더 — probe-sysml-render.mjs 로 따로 본다
- 비공허(2026-11-02 되돌려 봄): 거름(validate)의 ID 검사를 끄면 「구조층에 없는 ID…」 가,
  재사용 조건을 끄면 「같은 입력이면 … 재사용」 이 빨개진다.
  [5c](2026-11-03 되돌려 봄): 보내기 정규식을 postMessage 직접 호출로 되돌리면 「보내기 래퍼 …」 「같은 웹뷰 쪽끼리 …」 2개,
  structure.js 를 되돌리면 「같은 웹뷰 쪽끼리 …」 와 명령 제공자 단정 4개가 빨개진다.
  [5d](2026-11-03 되돌려 봄): 직속 이름을 빼면(part 'src') 「블록 = …」 「렌더는 …」 「package 와 같은 이름 …」 3개,
  문턱을 1 로 내리면 「아이템 1개 …」 「import 1건 …」 「선이 안 남은 외부 블록 …」 3개가 빨개진다.
  [5e](2026-11-03 되돌려 봄): 쪽 거르기를 끄면 「확장이 HTML 에 심은 …」, 묶음 초기화를 주인으로 보면 「여러 파일이 거는 …」,
  별칭을 무시하면 「부분 경로 별칭 …」 「폴더 단위 개요에서 …」 가 빨개진다.
  [6](2026-11-05 되돌려 봄): C4 를 끄면 「없는 끝은 C3, … C4 …」 가(남은 실패 C3,C7,C8), 끝 쌍 정렬을 빼면
  「정답이 구조층과 같으면 …」 「정답에 없는 예측은 …」 「채널 이름만 다르면 …」 3개가 빨개진다.
  [7](2026-11-05 되돌려 봄): 기록 폴더 기본값을 결과 폴더로 되돌리면 [7] 4건이 모두 빨개진다.
  [8](2026-11-05 되돌려 봄): 가져다 쓰기를 더하는 줄을 끄면 「--internal 이면 …」 「렌더는 파일 블록끼리 …」 2개가 빨개진다
- 실행: node <스킬>/source2block/tests/test-code2block.js (EX 패키지 selab-block-editor 에서 2026-11-16 옮겨 옴)
- 설계 문서: packages/selab-block-editor/docs/work/source-code2block-plan-20261029.md
-+----------------------------------------------------------------------------*/

const fs = require("fs");
const os = require("os");
const path = require("path");
const { buildStructure, coarsenStructure, renderSysml, convertFolder } = require("../lib");

let passed = 0;
let failed = 0;

function assert(name, condition, detail) {
  if (condition) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } else {
    failed++;
    console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? " - " + detail : ""}`);
  }
}

const SAMPLE = path.join(__dirname, "fixtures", "code2block", "sample");
// 시험은 정규식 추출기를 기준으로 쓰였다 — 기본(tree-sitter)으로 바뀐 뒤에도 같은 단정을 보려고 명시한다(2026-11-16)
const OPTIONS = { repoRoot: null, scanWorkspace: false, extractor: "regex" };

console.log("\n\x1b[1m[1] 블록 · 폴더\x1b[0m");
const s = buildStructure(SAMPLE, OPTIONS);
assert("파일 3개가 블록 3개", s.blocks.length === 3, JSON.stringify(s.blocks.map((b) => b.path)));
assert("블록 경로가 정렬돼 있다", JSON.stringify(s.blocks.map((b) => b.path)) === JSON.stringify(["media/view.js", "src/host.js", "src/util.js"]));
assert("폴더 = media · src", JSON.stringify(s.folders) === JSON.stringify(["media", "src"]));
assert("머리 설명 주석을 읽는다", s.blocks.find((b) => b.path === "src/util.js").description === "화면 갱신 도우미");

console.log("\n\x1b[1m[2] 선 — 경계 교환과 외부 체계만\x1b[0m");
const msg = s.interfaces.find((i) => i.channel === "웹뷰 메시지");
assert("웹뷰 메시지 인터페이스가 view.js ↔ host.js 하나", msg && msg.ends.join(" ") === "file:media/view.js file:src/host.js");
const items = msg ? msg.items.map((i) => `${i.name}:${i.from.slice(5)}→${i.to.slice(5)}`) : [];
assert("아이템 model 은 host → view", items.includes("model:src/host.js→media/view.js"), items.join(", "));
assert("아이템 ready 는 view → host", items.includes("ready:media/view.js→src/host.js"), items.join(", "));
assert("주석 속 postMessage(ghost)는 잡지 않는다", !JSON.stringify(s).includes("ghost"));
const ev = s.interfaces.find((i) => i.channel === "VS Code 이벤트");
assert("호스트 이벤트는 외부 블록 「VS Code 호스트」와의 인터페이스", ev && ev.ends.includes("external:VS Code 호스트") && ev.items[0].name === "workspace.onDidChangeTextDocument");
const cmd = s.interfaces.find((i) => i.channel === "VS Code 명령");
assert("workbench 명령은 호스트와의 인터페이스", cmd && cmd.items[0].name === "workbench.action.closePanel");
assert("파일 사이 import 는 선이 아니라 사이드카", s.dependencies.length === 0 && s.sidecar.internalImports.some((x) => x.spec === "./util"));
assert("node 내장 모듈은 플랫폼으로만", JSON.stringify(s.sidecar.platform) === JSON.stringify(["fs"]));
assert("근거에 파일과 줄 번호가 있다", msg.items.every((i) => i.evidence.every((e) => e.path && e.line > 0)));

console.log("\n\x1b[1m[3] 결정성\x1b[0m");
const again = buildStructure(SAMPLE, OPTIONS);
assert("같은 입력 → 같은 구조층", JSON.stringify(again) === JSON.stringify(s));
assert("같은 구조층 → 같은 .sysml", renderSysml(again) === renderSysml(s));

console.log("\n\x1b[1m[4] 렌더 형식\x1b[0m");
const text = renderSysml(s);
assert("최상위 package 는 Code-to-<입력 폴더 이름> · 그 안에 입력 폴더 이름 package", text.startsWith("package 'Code-to-sample' {\n    package 'sample' {"));
assert("파일은 #Component part", /#Component\n\s+part 'host\.js' \{/.test(text));
assert("인터페이스는 포트 사이 UI 문법", /interface Interface(_\d+)? connect 'sample'::'media'::'view\.js'\.Port(_\d+)? to 'sample'::'src'::'host\.js'\.Port(_\d+)?;/.test(text));
assert("아이템은 flow of — 보내는 쪽 포트에서 받는 쪽 포트로", /flow of 'model' from 'sample'::'src'::'host\.js'\.Port(_\d+)? to 'sample'::'media'::'view\.js'\.Port(_\d+)?;/.test(text));
assert("포트 쌍마다 인터페이스 하나", (text.match(/connect 'VS Code 호스트'\.Port(_\d+)? to 'sample'::'src'::'host\.js'\.Port(_\d+)?;/g) || []).length === 2);
assert("본문 있는 connection 이 없다", !/\bconnection\b[^;\n]*\{/.test(text));
assert("외부 블록 호스트는 EnablingSystem", /part 'VS Code 호스트' \{\n\s+attribute :>> puid = "SX-001";[\s\S]*?SystemRoleKind::EnablingSystem/.test(text));

console.log("\n\x1b[1m[5] convertFolder 산출 파일\x1b[0m");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-"));
try {
  const result = convertFolder(SAMPLE, { ...OPTIONS, outDir: out });
  assert(".sysml · .selab · .json 셋을 쓴다", ["sysml", "selab", "json"].every((k) => fs.existsSync(result.files[k])));
  const selab = JSON.parse(fs.readFileSync(result.files.selab, "utf8"));
  assert(".selab 관점은 SV", selab.viewpoint.mode === "SV" && selab.sourceScope.roots[0] === "sample_sv.sysml");
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

console.log("\n\x1b[1m[5b] 폴더 밖 패키지 의존 — 최상위 폴더 단위로 모은다\x1b[0m");
const ws = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-ws-"));
try {
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), text, "utf8");
  };
  put("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n");
  put("packages/lib-x/package.json", JSON.stringify({ name: "lib-x" }));
  put("packages/app/package.json", JSON.stringify({ name: "app" }));
  put("packages/app/src/a.js", "const x = require('lib-x');\n");
  put("packages/app/src/deep/b.js", "import { y } from 'lib-x';\n");
  put("packages/app/main.js", "const x = require('lib-x');\n");
  const w = buildStructure(path.join(ws, "packages", "app"), { scanWorkspace: false, extractor: "regex" });
  const deps = w.dependencies.map((d) => `${d.from}→${d.to}`);
  assert("src 아래 두 파일의 의존이 선 하나(src → lib-x)", deps.includes("src→lib-x") && w.dependencies.find((d) => d.from === "src").files.length === 2, deps.join(", "));
  assert("입력 폴더 바로 아래 파일은 파일에서 긋는다", deps.includes("main.js→lib-x") && w.dependencies.find((d) => d.from === "main.js").fromKind === "file", deps.join(", "));
  assert("선은 2개 · 파일 단위 3건은 사이드카", w.dependencies.length === 2 && w.sidecar.fileDependencies.length === 3);
  assert("폴더 끝은 package 경로로 렌더", renderSysml(w).includes("dependency from 'Code-to-app'::'app'::'src' to 'Code-to-app'::'lib-x';"));
  // tsconfig paths 가 다른 워크스페이스 패키지 하위 경로를 별칭으로 둬도 그 패키지 의존이다 — 폴더 안 별칭(@/…)만 기록에 남는다
  put("packages/app2/package.json", JSON.stringify({ name: "app2" }));
  put("packages/app2/tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "lib-x/client": ["../lib-x/dist/client/index.d.ts"], "@/*": ["src/*"] } } }));
  put("packages/app2/src/c.ts", "import { C } from 'lib-x/client';\nimport { D } from '@/d';\n");
  put("packages/app2/src/d.ts", "export const D = 1;\n");
  const w2 = buildStructure(path.join(ws, "packages", "app2"), { scanWorkspace: false, extractor: "regex" });
  assert("tsconfig 별칭 lib-x/client 은 밖 패키지 lib-x 의존이다", w2.dependencies.some((d) => d.from === "src" && d.to === "lib-x"), JSON.stringify(w2.dependencies));
  assert("폴더 안 별칭 @/d 는 그대로 폴더 안 import 기록이다", w2.sidecar.internalImports.map((i) => i.spec).join(",") === "@/d", JSON.stringify(w2.sidecar.internalImports));
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}

console.log("\n\x1b[1m[5c] 짝짓기 보강 — 보내기 래퍼 · 쪽 거르기 · 명령 제공자 근거(2026-11-03)\x1b[0m");
const ws2 = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-ws2-"));
try {
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(ws2, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws2, rel), text, "utf8");
  };
  put("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n  - 'packages/lsp/vscode-ext'\n");
  put("packages/app/package.json", JSON.stringify({ name: "app" }));
  put("packages/app/src/host.js", [
    "const vscode = require('vscode');",
    "panel.webview.onDidReceiveMessage((m) => { switch (m.type) { case 'ready': break; } });",
    "vscode.commands.executeCommand('svc.link.start');",
    "vscode.commands.executeCommand('svc.manifest.open');",
    "vscode.commands.executeCommand('lsp.ast.apply');",
  ].join("\n"));
  put("packages/app/media/a.js", "postEditorMessage({ type: 'ready' });\nns.Editor.post({ type: 'save' });\n");
  put("packages/app/media/b.js", "switch (op.type) { case 'save': break; }\n");
  put("packages/svc/package.json", JSON.stringify({ name: "svc", contributes: { commands: [{ command: "svc.manifest.open" }] } }));
  put("packages/svc/src/broker.js", "const K = { start: 'svc.link.start' };\ncommands.registerCommand(K.start, () => {});\n");
  put("packages/lsp/vscode-ext/package.json", JSON.stringify({ name: "lsp-ext" }));
  put("packages/lsp/crates/srv/src/backend.rs", "execute_command_provider: Some(ExecuteCommandOptions {\n    commands: vec![\n        \"lsp.ast.apply\".to_string(),\n    ],\n})\n");
  const w2 = buildStructure(path.join(ws2, "packages", "app"), { extractor: "regex", scanWorkspace: true }); // 다른 패키지 명령 훑기는 기본 끔(2026-11-17) — 이 시험은 켜고 본다
  const msgs = w2.interfaces.filter((i) => i.channel === "웹뷰 메시지").map((i) => i.ends.join(" "));
  assert("보내기 래퍼 postEditorMessage 의 ready 가 웹뷰 → 확장 선이 된다", msgs.includes("file:media/a.js file:src/host.js"), msgs.join(" / "));
  assert("같은 웹뷰 쪽끼리(a.js 의 save ↔ b.js 의 case 'save')는 짝짓지 않는다", !msgs.includes("file:media/a.js file:media/b.js") && w2.sidecar.unpairedSends.some((x) => x.type === "save"), msgs.join(" / "));
  const cmdEnds = w2.interfaces.filter((i) => i.channel === "VS Code 명령").flatMap((i) => i.items.map((x) => `${x.name}→${i.ends.find((e) => e.startsWith("external:"))}`));
  assert("상수로 등록한 명령(registerCommand(K.start))의 제공자를 찾는다", cmdEnds.includes("svc.link.start→external:svc"), cmdEnds.join(", "));
  assert("package.json 이 선언한 명령의 제공자를 찾는다", cmdEnds.includes("svc.manifest.open→external:svc"), cmdEnds.join(", "));
  assert("언어 서버 ExecuteCommandOptions 명령의 제공자를 찾는다(확장이 하위 폴더여도)", cmdEnds.includes("lsp.ast.apply→external:lsp-ext"), cmdEnds.join(", "));
  assert("해석 못 한 명령이 남지 않는다", w2.sidecar.unresolvedCommands.length === 0, JSON.stringify(w2.sidecar.unresolvedCommands));
  // 범위 원칙(기본): 다른 패키지를 훑지 않는다 — 패키지 밖 명령은 「바깥(확인 안 함)」 블록으로, 누가 받는지 따라가지 않는다
  const w3 = buildStructure(path.join(ws2, "packages", "app"), { extractor: "regex" });
  const ends3 = w3.interfaces.filter((i) => i.channel === "VS Code 명령").flatMap((i) => i.items.map((x) => `${x.name}→${i.ends.find((e) => e.startsWith("external:"))}`)).sort();
  assert("기본은 다른 패키지를 훑지 않고 패키지 밖 명령을 「바깥(확인 안 함)」 하나로 긋는다(주인 못 찾음으로 남기지 않는다)",
    JSON.stringify(ends3) === JSON.stringify(["lsp.ast.apply→external:바깥(확인 안 함)", "svc.link.start→external:바깥(확인 안 함)", "svc.manifest.open→external:바깥(확인 안 함)"]) && w3.sidecar.unresolvedCommands.length === 0 && !w3.externals.some((e) => e.name === "svc"),
    JSON.stringify({ ends3, externals: w3.externals.map((e) => e.name) }));
} finally {
  fs.rmSync(ws2, { recursive: true, force: true });
}

console.log("\n\x1b[1m[5d] 폴더 단위 개요 — 블록 = 폴더 · 자잘한 선은 사이드카(2026-11-03)\x1b[0m");
const ws3 = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-ws3-"));
try {
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(ws3, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws3, rel), text, "utf8");
  };
  put("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n");
  put("packages/lib-x/package.json", JSON.stringify({ name: "lib-x" }));
  put("packages/app/package.json", JSON.stringify({ name: "app" }));
  put("packages/app/src/host.js", [
    "const vscode = require('vscode');",
    "const h = require('./panel/h');",
    "const x = require('lib-x');",
    "panel.webview.onDidReceiveMessage((m) => { switch (m.type) { case 'a': case 'b': case 'c': break; } });",
  ].join("\n"));
  put("packages/app/src/two.js", "const h = require('./panel/h');\n");
  put("packages/app/src/three.js", "const h = require('./panel/h.js');\n");
  put("packages/app/src/panel/h.js", "const host = require('../host');\n");
  put("packages/app/media/x/a.js", "postMessage({ type: 'a' });\npostMessage({ type: 'b' });\n");
  put("packages/app/media/y/b.js", "postMessage({ type: 'c' });\n");
  const fine = buildStructure(path.join(ws3, "packages", "app"), { scanWorkspace: false, extractor: "regex" });
  const before = JSON.stringify(fine);
  const c = coarsenStructure(fine);
  const ref = (b) => `${b.folder}::${b.name}`;
  assert("블록 = 파일이 든 폴더(최상위 폴더 직속 파일은 「<폴더> 직속」)", JSON.stringify(c.blocks.map(ref)) === JSON.stringify(["media::x", "media::y", "src::panel", "src::src 직속"]), c.blocks.map(ref).join(", "));
  const ifaces = c.interfaces.map((i) => `${i.ends.join(" ")}:${i.items.length}`);
  assert("아이템 2개 인터페이스는 그린다(media/x ↔ src)", ifaces.includes("file:media/x file:src:2"), ifaces.join(" / "));
  assert("아이템 1개 인터페이스는 그리지 않고 사이드카에(media/y)", !ifaces.some((x) => x.startsWith("file:media/y")) && c.sidecar.hiddenInterfaces.some((i) => i.ends.includes("file:media/y")), ifaces.join(" / "));
  const deps = c.dependencies.map((d) => `${d.from}→${d.to}:${d.count}`);
  assert("폴더 사이 import 3건은 의존선(src → src/panel)", deps.includes("src→src/panel:3"), deps.join(", "));
  assert("import 1건 의존은 사이드카에(src/panel → src · src → lib-x)", c.sidecar.hiddenDependencies.some((d) => d.from === "src/panel" && d.to === "src") && c.sidecar.hiddenDependencies.some((d) => d.to === "lib-x"), deps.join(", "));
  assert("선이 안 남은 외부 블록은 뺀다(lib-x)", !c.externals.some((e) => e.name === "lib-x") && c.sidecar.hiddenExternals.includes("lib-x"));
  const text = renderSysml(c);
  assert("렌더는 package 안 폴더 part 를 가리킨다", text.includes("connect 'app'::'media'::'x'.Port to 'app'::'src'::'src 직속'.Port;") && text.includes("dependency from 'Code-to-app'::'app'::'src'::'src 직속' to 'Code-to-app'::'app'::'src'::'panel';"), text.split("\n").filter((l) => /connect|dependency/.test(l)).join(" | "));
  assert("package 와 같은 이름의 part 를 두지 않는다('src'::'src' 오해석 방지)", !/part 'src' \{/.test(text) && !/part 'media' \{/.test(text));
  assert("입력 구조층은 바뀌지 않는다", JSON.stringify(fine) === before);
  assert("같은 입력이면 같은 개요", JSON.stringify(coarsenStructure(fine)) === JSON.stringify(c));
  const all = coarsenStructure(fine, { minItems: 1, minImports: 1 });
  assert("문턱을 1로 내리면 숨긴 것이 다 나온다", all.sidecar.hiddenInterfaces.length === 0 && all.sidecar.hiddenDependencies.length === 0 && all.interfaces.length === c.interfaces.length + c.sidecar.hiddenInterfaces.length);
} finally {
  fs.rmSync(ws3, { recursive: true, force: true });
}

console.log("\n\x1b[1m[5e] 전역 이름 공간 — import 없이 window.SELAB 로 부르는 관계(2026-11-03)\x1b[0m");
const ws4 = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-ws4-"));
try {
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(ws4, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws4, rel), text, "utf8");
  };
  put("app/src/host.js", "const vscode = require('vscode');\nconst html = `<script>window.SELAB.Editor.i18n = {};</script>`;\n");
  put("app/media/core/graph.js", [
    "const ns = (window.SELAB = window.SELAB || {});",
    "ns.MxGraph = ns.MxGraph || {};",
    "ns.MxGraph.Fold = class Fold {};",
    "// ns.MxGraph.Ghost = 1;  주석 속 정의는 사실이 아니다",
  ].join("\n"));
  put("app/media/ui/menu.js", [
    "const ns = (window.SELAB = window.SELAB || {});",
    "ns.MxGraph = ns.MxGraph || {};",
    "const f = new ns.MxGraph.Fold();",
    "const t = window.SELAB?.Editor?.i18n?.title;",
    "ns.MxGraph.Ghost;",
  ].join("\n"));
  put("app/media/ui/alias.js", "const G = window.SELAB?.MxGraph;\nG.Fold.prototype.run();\n");
  const g = buildStructure(path.join(ws4, "app"), { repoRoot: null, scanWorkspace: false, extractor: "regex" });
  const refs = g.sidecar.globalRefs.map((r) => `${r.from}→${r.to}:${r.name}`);
  assert("ns.경로 사용을 그 경로를 정의한 파일로 잇는다", refs.includes("media/ui/menu.js→media/core/graph.js:SELAB.MxGraph.Fold"), refs.join(", "));
  assert("부분 경로 별칭(const G = window.SELAB?.MxGraph)으로 쓴 것도 잇는다", refs.includes("media/ui/alias.js→media/core/graph.js:SELAB.MxGraph.Fold"), refs.join(", "));
  assert("여러 파일이 거는 묶음 초기화(ns.MxGraph = ns.MxGraph || {})는 주인이 아니다", !refs.some((r) => r.endsWith(":SELAB.MxGraph")), refs.join(", "));
  assert("주석 속 정의는 주인이 되지 않는다", !refs.some((r) => r.includes("Ghost")), refs.join(", "));
  const inj = g.sidecar.injectedGlobals.map((r) => `${r.from}→${r.to}:${r.name}`);
  assert("확장이 HTML 에 심은 전역은 의존이 아니라 주입으로 따로 남긴다", inj.includes("media/ui/menu.js→src/host.js:SELAB.Editor.i18n") && !refs.some((r) => r.includes("src/host.js")), `${refs.join(", ")} / ${inj.join(", ")}`);
  const c = coarsenStructure(g, { minImports: 1 });
  assert("폴더 단위 개요에서 폴더 사이 의존이 된다(media/ui → media/core)", c.dependencies.some((d) => d.from === "media/ui" && d.to === "media/core" && d.toKind === "block" && d.count === 2), c.dependencies.map((d) => `${d.from}→${d.to}:${d.count}`).join(", "));
  assert("파일 단위 그림에는 선을 늘리지 않는다(사이드카만)", g.dependencies.length === 0 && g.interfaces.every((i) => i.channel !== "전역"));
} finally {
  fs.rmSync(ws4, { recursive: true, force: true });
}

(async () => {
  console.log("\n\x1b[1m[6] 2단계 AI 보강 — 가짜 LLM\x1b[0m");
  const { buildEnrichmentRequest, validateEnrichment, applyEnrichment, enrichStructure } = require("../lib/enrich");
  const ids = Object.fromEntries(s.blocks.map((b) => [b.path, b.id]));
  const host = s.externals.find((e) => e.kind === "host").id;
  const goodReply = {
    blocks: s.blocks.map((b) => ({ id: b.id, summary: `${b.name} 의 역할` })),
    items: [...new Set(s.interfaces.flatMap((i) => i.items.map((x) => x.name)))].map((n, k) => ({ name: n, display: `아이템 ${k}` })),
    candidates: [{ channel: "웹뷰 메시지", item: "x", from: ids["media/view.js"], to: host, confidence: 0.4, rationale: "시험" }],
  };

  const req = buildEnrichmentRequest(s);
  assert("요청에 블록 ID 와 아이템 코드 이름이 있다", req.user.includes(ids["src/host.js"]) && req.user.includes("\"model\""));
  assert("요청에 소스 원문은 넣지 않는다(사실 표만)", !req.user.includes("acquireVsCodeApi"));

  const bad = validateEnrichment({ blocks: [{ id: "SC-999", summary: "가짜" }], items: [{ name: "없는것", display: "x" }], candidates: [{ from: "SC-999", to: host }] }, s);
  assert("구조층에 없는 ID·아이템·후보 끝은 거른다", bad.enrichment.blocks.length === 0 && bad.enrichment.items.length === 0 && bad.enrichment.candidates.length === 0);
  assert("빠진 블록·아이템을 위반으로 알린다", bad.errors.some((e) => e.includes("설명이 빠진 블록")) && bad.errors.some((e) => e.includes("표시 이름이 빠진")));
  const dup = validateEnrichment({ blocks: [], items: [{ name: "model", display: "같은" }, { name: "ready", display: "같은" }], candidates: [] }, s);
  assert("서로 다른 코드 이름에 같은 표시 이름은 거부", dup.enrichment.items.length === 1 && dup.errors.some((e) => e.includes("겹친다")));

  const v = validateEnrichment(goodReply, s);
  const merged = applyEnrichment(s, v.enrichment);
  assert("보강 뒤에도 블록·인터페이스·의존 개수가 같다", merged.blocks.length === s.blocks.length && merged.interfaces.length === s.interfaces.length && merged.dependencies.length === s.dependencies.length);
  assert("원본 구조층은 바뀌지 않는다(사본에만 덧붙임)", !("summary" in s.blocks[0]) && !s.sidecar.candidates);
  assert("연결 후보는 사이드카에만, 검토 필요로", merged.sidecar.candidates.length === 1 && merged.sidecar.candidates[0].review_status === "needs_review");

  const text = renderSysml(merged);
  assert("렌더는 표시 이름으로 flow 를 그린다", /flow of '아이템 \d+' from/.test(text) && !/flow of 'model'/.test(text));
  assert("블록 설명은 part 안 doc 으로", /part 'host\.js' \{\n\s+doc \/\* host\.js 의 역할 \*\//.test(text));
  assert("후보는 그림에 없다(인터페이스 개수 그대로)", (text.match(/\binterface Interface/g) || []).length === s.interfaces.length);

  let calls = 0;
  const replies = ["설명 없이 끝난 응답", JSON.stringify(goodReply)];
  const fakeLlm = async () => replies[Math.min(calls++, replies.length - 1)];
  const first = await enrichStructure(s, { llm: fakeLlm, model: "fake" });
  assert("JSON 이 아니면 위반을 붙여 한 번 더 부른다", calls === 2 && first.record.attempts.length === 2 && first.record.remainingErrors.length === 0);
  const again = await enrichStructure(s, { llm: fakeLlm, model: "fake", cached: first.record });
  assert("같은 입력이면 이전 결과를 재사용한다(LLM 안 부름)", again.reused && calls === 2);
  const other = await enrichStructure(s, { llm: async () => JSON.stringify(goodReply), model: "other-model", cached: first.record });
  assert("모델이 바뀌면 재사용하지 않는다", !other.reused);

  console.log("\n\x1b[1m[6] 검증 L0 · 정답 대조(2026-11-05)\x1b[0m");
  const { validateStructure } = require("../lib/validate");
  const { evaluateStructure, compareGolds, checkGold } = require("../lib/evaluate");
  const base = buildStructure(SAMPLE, OPTIONS);
  const ok = validateStructure(base, { inputDir: SAMPLE });
  assert("정상 구조층은 L0 를 모두 통과한다(파일 단위)", ok.pass && ok.checks.length === 8, ok.checks.filter((c) => !c.pass).map((c) => `${c.id}:${c.examples[0]}`).join(" / "));
  const c7 = ok.checks.find((c) => c.id === "C7");
  assert("근거 검사는 실제로 근거를 셌다(비공허)", c7.evidence > 0 && c7.lineRangeChecked);
  const okFolder = validateStructure(coarsenStructure(base, { minItems: 1, minImports: 1 }), { inputDir: SAMPLE });
  assert("폴더 단위 개요도 L0 를 모두 통과한다", okFolder.pass, okFolder.checks.filter((c) => !c.pass).map((c) => `${c.id}:${c.examples[0]}`).join(" / "));
  const noDir = validateStructure(base);
  assert("inputDir 이 없으면 줄 범위를 건너뛰었다고 기록한다(통과로 숨기지 않는다)", noDir.skipped.length === 1 && !noDir.checks.find((c) => c.id === "C7").lineRangeChecked);

  const broken = JSON.parse(JSON.stringify(base));
  const iface0 = broken.interfaces[0];
  iface0.ends = [iface0.ends[0], "file:없는/파일.js"];
  broken.interfaces[1] = broken.interfaces[1] || JSON.parse(JSON.stringify(base.interfaces[0]));
  broken.interfaces[1].items[0].from = "file:엉뚱한.js";
  broken.interfaces[1].items[0].evidence = [{ path: broken.interfaces[1].items[0].evidence[0].path, line: 99999 }];
  broken.externals.push({ id: "SX-999", name: "아무도 안 쓰는 외부", kind: "workspace-package" });
  const brokenL0 = validateStructure(broken, { inputDir: SAMPLE });
  const failedIds = brokenL0.checks.filter((c) => !c.pass).map((c) => c.id);
  assert("없는 끝은 C3, 방향이 틀린 아이템은 C4, 파일 밖 줄은 C7, 고아 외부 블록은 C8 이 잡는다", ["C3", "C4", "C7", "C8"].every((id) => failedIds.includes(id)) && !brokenL0.pass, failedIds.join(","));

  const gold = { schema: "code-sv-gold-v0.1", input: "sample", author: "저자 A", interfaces: base.interfaces.map((i) => ({ channel: i.channel, ends: [...i.ends].reverse(), items: i.items.map((t) => t.name) })) };
  const perfect = evaluateStructure(base, gold);
  assert("정답이 구조층과 같으면(끝 순서만 다르게) 정밀도·재현율 1", perfect.interfaces.precision === 1 && perfect.interfaces.recall === 1 && perfect.items.recall === 1);
  const partial = JSON.parse(JSON.stringify(gold));
  partial.interfaces = partial.interfaces.slice(1);
  partial.interfaces.push({ channel: "REST", ends: ["file:src/host.js", "external:서버"], items: ["GET /x"] });
  const p = evaluateStructure(base, partial);
  assert("정답에 없는 예측은 정밀도를, 추출기가 못 잡은 정답은 재현율을 깎는다", p.interfaces.matched === base.interfaces.length - 1 && p.extra.length === 1 && p.missed.length === 1 && p.interfaces.precision < 1 && p.interfaces.recall < 1);
  const renamed = JSON.parse(JSON.stringify(gold));
  renamed.interfaces[0].channel = "다른 채널";
  const r = evaluateStructure(base, renamed);
  assert("채널 이름만 다르면 엄격 대조에서는 빠지고 느슨 대조(끝 쌍)에서는 맞는다", r.interfaces.matched === base.interfaces.length - 1 && r.interfacesLoose.matched === r.interfacesLoose.gold);
  const ab = compareGolds(gold, partial);
  const ba = compareGolds(partial, gold);
  assert("정답 두 벌의 일치도(F1)는 방향과 무관하다", ab.interfaces.f1 === ba.interfaces.f1 && ab.interfaces.f1 > 0 && ab.interfaces.f1 < 1);
  assert("정답 형식이 틀리면 대조하지 않고 문제를 말한다", checkGold({ schema: "x", interfaces: [{ ends: ["a"] }] }).length >= 3);
  let threw = false;
  try {
    evaluateStructure(coarsenStructure(base), gold);
  } catch {
    threw = true;
  }
  assert("폴더 단위 개요는 정답 대조 대상이 아니다(예외)", threw);

  console.log("\n\x1b[1m[7] 산출 배치 — 결과 폴더에는 .sysml 만, 기록은 meta/(2026-11-05)\x1b[0m");
  const { convertFolderEnriched } = require("../lib");
  const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "c2b-layout-"));
  try {
    convertFolder(SAMPLE, { ...OPTIONS, outDir: outRoot });
    convertFolder(SAMPLE, { ...OPTIONS, outDir: outRoot, unit: "folder" });
    const top = fs.readdirSync(outRoot, { withFileTypes: true });
    const topFiles = top.filter((e) => e.isFile()).map((e) => e.name).sort();
    assert("결과 폴더의 파일은 .sysml 뿐이다", topFiles.length === 2 && topFiles.every((n) => n.endsWith(".sysml")), topFiles.join(", "));
    const metaPath = path.join(outRoot, "meta");
    const meta = fs.existsSync(metaPath) ? fs.readdirSync(metaPath).sort() : [];
    assert("구조층 JSON 은 meta/ 에 있다(파일·폴더 단위)", meta.includes("sample_sv.json") && meta.includes("sample_sv_folder.json"), meta.join(", "));
    let llmCalls = 0;
    const llm = async () => {
      llmCalls++;
      return JSON.stringify(goodReply);
    };
    await convertFolderEnriched(SAMPLE, { ...OPTIONS, outDir: outRoot, llm, model: "fake" });
    const second = await convertFolderEnriched(SAMPLE, { ...OPTIONS, outDir: outRoot, llm, model: "fake" });
    assert("AI 기록도 meta/ 에 쓰고 다음 실행이 거기서 재사용한다", fs.existsSync(path.join(outRoot, "meta", "sample_sv.enrich.json")) && second.reused && llmCalls === 1);
    assert("AI 보강 뒤에도 결과 폴더에 JSON 이 새지 않는다", fs.readdirSync(outRoot).filter((n) => n.endsWith(".json")).length === 0);
  } finally {
    fs.rmSync(outRoot, { recursive: true, force: true });
  }

  console.log("\n\x1b[1m[8] 폴더 안 가져다 쓰기도 의존으로(--internal, 2026-11-05)\x1b[0m");
  const { addInternalDependencies } = require("../lib/internal");
  const plain = buildStructure(SAMPLE, OPTIONS);
  const withInternal = addInternalDependencies(plain);
  const hostToUtil = withInternal.dependencies.find((d) => d.from === "src/host.js" && d.to === "src/util.js");
  assert("기본은 폴더 안 가져다 쓰기를 긋지 않는다", !plain.dependencies.some((d) => d.toKind === "block"));
  assert("--internal 이면 가져다 쓰는 파일 → 쓰이는 파일로 의존을 긋는다", hostToUtil && hostToUtil.fromKind === "file" && hostToUtil.toKind === "block" && hostToUtil.internal.includes("import"));
  assert("폴더 안 의존을 더해도 인터페이스·블록은 그대로다", withInternal.interfaces.length === plain.interfaces.length && withInternal.blocks.length === plain.blocks.length && !("internalDependencies" in plain));
  const internalL0 = validateStructure(withInternal, { inputDir: SAMPLE });
  assert("폴더 안 의존을 더한 구조층도 L0 를 통과한다", internalL0.pass, internalL0.checks.filter((c) => !c.pass).map((c) => `${c.id}:${c.examples[0]}`).join(" / "));
  assert("렌더는 파일 블록끼리 dependency 를 쓴다", /dependency from 'Code-to-sample'::'sample'::'src'::'host\.js' to 'Code-to-sample'::'sample'::'src'::'util\.js';/.test(renderSysml(withInternal)));
  let threwFolder = false;
  try {
    addInternalDependencies(coarsenStructure(plain));
  } catch {
    threwFolder = true;
  }
  assert("폴더 단위 개요에는 쓰지 않는다(예외 — 이미 폴더끼리 모아 긋는다)", threwFolder);
  const sufRoot = fs.mkdtempSync(path.join(os.tmpdir(), "c2b-suffix-"));
  try {
    const r = convertFolder(SAMPLE, { ...OPTIONS, outDir: sufRoot, internal: true, suffix: "v9" });
    assert("--suffix 는 산출 이름 끝에 붙어 기존 판을 덮지 않는다", path.basename(r.files.sysml) === "sample_sv_v9.sysml" && r.structure.internalDependencies === true);
  } finally {
    fs.rmSync(sufRoot, { recursive: true, force: true });
  }

  console.log("\n\x1b[1m[9] 서브시스템 관계도 — 관계도 표현 규칙 1차(--subsystem, 2026-11-06)\x1b[0m");
  // 폴더 a·b·c 와 밖 패키지 ext·gone. 호출 a→b 21 · b→a 17 · b→c 1 · c→a 4 · a→ext 6 · c→gone 1, 메시지 a↔b 3, 명령 a→ext 1.
  //   순환 a→b→a 에서 b→a(17), a→b→c→a 에서 b→c(1)가 끊기 쉬운 선이라 빨강이다.
  const { applyRelationRules, widthBin } = require("../lib/relationView");
  const { relationDiagramOf, renderSelab } = require("../lib/render");
  const blk = (name) => ({ id: `SC-${name}`, path: `p/${name}`, name, folder: "p", unit: "folder", files: [`p/${name}/x.js`] });
  const item = (name, from, to) => ({ name, from, to, evidence: [] });
  const folderStructure = {
    schema: "code-sv-structure-v0.1",
    unit: "folder",
    input: { name: "x", path: "x", package: "x" },
    folders: ["p"],
    blocks: [blk("a"), blk("b"), blk("c")],
    externals: [{ id: "SX-001", name: "ext", kind: "workspace-package" }, { id: "SX-002", name: "gone", kind: "workspace-package" }],
    interfaces: [
      { channel: "웹뷰 메시지", ends: ["file:p/a", "file:p/b"], items: [item("save", "file:p/a", "file:p/b"), item("ready", "file:p/a", "file:p/b"), item("load", "file:p/a", "file:p/b"), item("model", "file:p/b", "file:p/a")] },
      { channel: "VS Code 명령", ends: ["external:ext", "file:p/a"], items: [item("ext.run", "file:p/a", "external:ext")] },
    ],
    dependencies: [
      { from: "p/a", to: "p/b", toKind: "block", count: 21 },
      { from: "p/b", to: "p/a", toKind: "block", count: 17 },
      { from: "p/b", to: "p/c", toKind: "block", count: 1 },
      { from: "p/c", to: "p/a", toKind: "block", count: 4 },
      { from: "p/a", to: "ext", toKind: "external", count: 6 },
      { from: "p/c", to: "gone", toKind: "external", count: 1 },
    ],
    sidecar: {},
  };
  const before = JSON.stringify(folderStructure);
  const sub = applyRelationRules(folderStructure);
  const dep = (from, to) => sub.dependencies.find((d) => d.from === from && d.to === to);
  assert("굵기 구간은 절대값 — 5→1 · 6→2 · 15→2 · 16→3 · 30→3 · 31→4", [5, 6, 15, 16, 30, 31].map(widthBin).join(",") === "1,2,2,3,3,4");
  assert("순환마다 폭이 가장 좁은 선만 빨강 — b→a(17) · b→c(1), a→b(21)는 회색", dep("p/b", "p/a")?.relation.red === "cycle" && dep("p/b", "p/c")?.relation.red === "cycle" && !dep("p/a", "p/b")?.relation.red);
  assert("폭 2 이하는 숨기되 빨강은 숨기지 않는다 — c→gone · 명령 1개 · 메시지 b→a 1개 숨김, b→c(1·빨강) 보임",
    !dep("p/c", "p/gone") && !dep("p/c", "gone") && !sub.interfaces.some((i) => i.channel === "VS Code 명령") && !!dep("p/b", "p/c") && sub.sidecar.hiddenRelations.length === 3);
  assert("선이 하나도 안 남는 밖 블록은 뺀다 — gone 빠지고 ext 남음", sub.externals.map((e) => e.name).join(",") === "ext");
  assert("블록별 숨긴 선 수를 남긴다", sub.relationSummary.hiddenBy["p/c"] === 1 && sub.relationSummary.hiddenBy["p/a"] === 2 && sub.relationSummary.hiddenBy["p/b"] === 1, JSON.stringify(sub.relationSummary.hiddenBy));
  assert("종류와 라벨 「(폭)」 — 폴더 사이 의존은 가져다 쓰기(import), 밖 패키지 의존은 package, 웹뷰 메시지는 msg",
    dep("p/a", "p/b").relation.kind === "import" && dep("p/a", "p/b").relation.label === "(21)" && dep("p/a", "ext").relation.kind === "package"
    && sub.interfaces[0].relation.kind === "msg" && sub.interfaces[0].relation.width === 3);
  // 선 종류 여섯(2026-11-09) — 의존 셋 · 인터페이스 셋. 폭 문턱에 안 걸리게 이름을 넉넉히 준다.
  {
    const names = (n) => Array.from({ length: n }, (_, i) => `n${i}`);
    const kinds = applyRelationRules({ ...folderStructure,
      interfaces: [
        { channel: "VS Code 명령", ends: ["external:ext", "file:p/a"], items: names(4).map((n) => item(n, "file:p/a", "external:ext")) },
        { channel: "VS Code 이벤트", ends: ["external:VS Code 호스트", "file:p/b"], items: names(4).map((n) => item(n, "external:VS Code 호스트", "file:p/b")) },
      ],
      dependencies: [
        { from: "p/a", to: "p/b", toKind: "block", count: 5, imports: [{ from: "p/a/x.js", to: "p/b/x.js", kind: "import", names: names(3) }, { from: "p/a/x.js", to: "p/b/g.js", kind: "global", names: ["G1", "G2"] }] },
        { from: "p/b", to: "p/c", toKind: "block", count: 5, imports: [{ from: "p/b/x.js", to: "p/c/g.js", kind: "global", names: names(5) }] },
      ],
    });
    const k = (from, to) => kinds.dependencies.find((d) => d.from === from && d.to === to)?.relation.kind;
    const ik = (ch) => kinds.interfaces.find((i) => i.channel === ch)?.relation.kind;
    assert("의존 종류 — 파일 가져다 쓰기가 하나라도 섞이면 import, 전역만 부르면 global",
      k("p/a", "p/b") === "import" && k("p/b", "p/c") === "global", `${k("p/a", "p/b")} · ${k("p/b", "p/c")}`);
    assert("인터페이스 종류 — 명령은 command, VS Code 이벤트는 event",
      ik("VS Code 명령") === "command" && ik("VS Code 이벤트") === "event", `${ik("VS Code 명령")} · ${ik("VS Code 이벤트")}`);
    assert("종류별 개수를 요약에 남긴다", kinds.relationSummary.counts.byKind.import === 1 && kinds.relationSummary.counts.byKind.global === 1
      && kinds.relationSummary.counts.byKind.command === 1 && kinds.relationSummary.counts.byKind.event === 1, JSON.stringify(kinds.relationSummary.counts.byKind));
    // 명령도 방향마다 나눈다(2026-11-09 — 밖 블록과 서로의 명령을 부르면 종전엔 한 선으로 남았다)
    const both = applyRelationRules({ ...folderStructure, dependencies: [], interfaces: [
      { channel: "VS Code 명령", ends: ["external:ext", "file:p/a"], items: [...names(3).map((n) => item(n, "file:p/a", "external:ext")), ...["m0", "m1", "m2"].map((n) => item(n, "external:ext", "file:p/a"))] },
    ] });
    const dirs = both.interfaces.map((i) => i.direction).sort();
    assert("명령도 서로 부르면 방향마다 선이 하나씩(규칙 4)",
      both.interfaces.length === 2 && dirs[0] === "external:ext->file:p/a" && dirs[1] === "file:p/a->external:ext"
      && both.interfaces.every((i) => i.items.every((x) => `${x.from}->${x.to}` === i.direction)), JSON.stringify(dirs));
  }
  assert("메시지는 오가는 방향마다 나눈다(규칙 4) — a→b 3개 보임 · b→a 1개는 숨김, 보이는 쪽 아이템은 한 방향뿐",
    sub.interfaces.length === 1 && sub.interfaces[0].direction === "file:p/a->file:p/b" && sub.interfaces[0].items.every((x) => x.from === "file:p/a")
    && sub.sidecar.hiddenRelations.some((h) => h.kind === "msg" && h.width === 1));
  // 가져다 쓰기 근거(imports)가 있으면 폭 = 서로 다른 이름 수 — 같은 파일의 같은 이름은 한 번, 이름 못 뽑은 파일은 그 파일 하나
  const withNames = applyRelationRules({ ...folderStructure, dependencies: [
    { from: "p/a", to: "p/b", toKind: "block", count: 4, imports: [
      { from: "p/a/x.js", to: "p/b/x.js", kind: "import", names: ["f", "g"] },
      { from: "p/a/y.js", to: "p/b/x.js", kind: "import", names: ["f"] },
      { from: "p/a/z.js", to: "p/b/w.js", kind: "import" },
      { from: "p/a/x.js", to: "p/b/x.js", kind: "global", names: ["SELAB.B.H"] },
    ] },
  ] });
  assert("폭 = 경계를 넘어 쓰인 서로 다른 이름 수(규칙 5) — 파일 쌍 4 → 이름 4(f · g · w 파일 · 전역 H), 같은 이름 f 는 한 번",
    withNames.dependencies[0].relation.width === 4 && /\(4\)$/.test(withNames.dependencies[0].relation.label) && /서로 다른 이름 수/.test(withNames.relationSummary.header));
  // 갈래(2026-11-09) — 「목적 섞임」은 AI 가 아니라 로직이 갈래 수로 정한다. 파일 가져다 쓰기는 도착 파일마다, 전역 · 이름은 첫 낱말마다 한 갈래.
  {
    const R = require("../lib/relationView");
    const two = applyRelationRules({ ...folderStructure, interfaces: [], dependencies: [
      { from: "p/a", to: "p/b", toKind: "block", count: 3, imports: [
        { from: "p/a/x.js", to: "p/b/store.js", kind: "import", names: ["load", "save"] },
        { from: "p/a/y.js", to: "p/b/store.js", kind: "import", names: ["drop"] },
        { from: "p/a/x.js", to: "p/b/g.js", kind: "global", names: ["SELAB.Editor.showToast"] },
      ] },
    ] });
    const l2 = two.dependencies[0].relation;
    assert("라벨 = 그 선이 쓰는 이름 둘 + 「외 N」 + (폭) · 갈래 둘(도착 파일 store · 전역 첫 낱말 show)은 넓은 선이 아니다",
      l2.branches === 2 && !l2.wide && l2.label === "drop · load 외 2 (4)", JSON.stringify(l2));
    const three = applyRelationRules({ ...folderStructure, dependencies: [], interfaces: [
      { channel: "웹뷰 메시지", ends: ["file:p/a", "file:p/b"], items: ["collab:peer", "collab:join", "export-png", "fold-node"].map((n) => item(n, "file:p/a", "file:p/b")) },
    ] });
    const l3 = three.interfaces[0].relation;
    assert(`갈래 ${R.WIDE_MIN_BRANCHES} 이상이면 넓은 선 — 그래도 라벨은 이름(「목적 섞임」 같은 빈말 없음) · 머리줄에 섞임 없음`,
      l3.branches === 3 && l3.wide === true && l3.label === "collab:join · collab:peer 외 2 (4)" && !/섞임/.test(three.relationSummary.header), `${JSON.stringify(l3)} · ${three.relationSummary.header}`);
    assert("같은 입력이면 갈래 · 섞임 판정이 늘 같다(결정적)", JSON.stringify(applyRelationRules({ ...folderStructure, dependencies: [], interfaces: three.interfaces.map(({ relation, ...x }) => x) }).interfaces[0].relation) === JSON.stringify(l3));
    assert("이름 첫 낱말 — SELAB.Editor.showToast → show · selab.relationLink.confirm → relation · collab:peerSelections → collab",
      R.nameHead("SELAB.Editor.showToast") === "show" && R.nameHead("selab.relationLink.confirm") === "relation" && R.nameHead("collab:peerSelections") === "collab");
  }
  assert("입력 구조층은 바꾸지 않는다 · 같은 입력이면 같은 결과", JSON.stringify(folderStructure) === before && JSON.stringify(applyRelationRules(folderStructure)) === JSON.stringify(sub));
  const rd = relationDiagramOf(sub);
  const keys = Object.keys(rd.edges);
  // 서브시스템 관계도는 폴더 묶음 없이 펼치되, 펼친 블록을 패키지 이름 묶음 하나(Code-to-x::x)에 담는다(2026-11-09) — 밖 패키지 블록은 그 밖(Code-to-x::ext).
  assert("관계도 칸 키 = LSP 선 id 꼴(루트::같은 이름 묶음::펼친 블록, 포트, :종류)",
    keys.includes("Code-to-x::x::p/a->Code-to-x::x::p/b:dependency") && keys.includes("Code-to-x::x::p/a->Code-to-x::ext:dependency") && keys.includes("Code-to-x::x::p/a::Port->Code-to-x::x::p/b::Port:interface"), keys.join(" | "));
  assert("보이는 선마다 칸 항목 하나 · 빨강 사유가 실린다", keys.length === sub.dependencies.length + sub.interfaces.length && rd.edges["Code-to-x::x::p/b->Code-to-x::x::p/a:dependency"].red === "cycle");
  assert("블록 줄 = 규모 · 숨긴 선(2차) — c 「파일 1 · 숨긴 선 1」 · a 「파일 1 · 숨긴 선 2」, 숨긴 선 없는 블록은 「파일 N」만",
    rd.blocks["Code-to-x::x::p/c"]?.lines.join("|") === "파일 1 · 숨긴 선 1" && rd.blocks["Code-to-x::x::p/a"]?.lines.join("|") === "파일 1 · 숨긴 선 2"
    && relationDiagramOf(applyRelationRules({ ...folderStructure, interfaces: [] })).blocks["Code-to-x::x::p/b"]?.lines.join("|") === "파일 1", JSON.stringify(rd.blocks));
  {
    const flat = renderSysml(sub);
    assert("서브시스템 .sysml 은 Code-to 루트 아래 패키지 이름 묶음(x) 하나에 블록을 펼친다(이름 = 폴더 경로) · 밖 블록은 그 밖 · 폴더 단위 개요는 종전대로 묶음 안",
      !/package 'p'/.test(flat) && /^package 'Code-to-x' \{/m.test(flat) && /^    package 'x' \{/m.test(flat) && /part 'p\/a'/.test(flat) && /dependency from 'Code-to-x'::'x'::'p\/a' to 'Code-to-x'::'x'::'p\/b';/.test(flat)
      && /^    #?\w*\s*part 'ext'|^    part 'ext'/m.test(flat)
      && /^    package '/m.test(renderSysml(coarsenStructure(buildStructure(SAMPLE, OPTIONS)))), flat.split("\n").filter((l) => /package|part '/.test(l)).join(" / "));
  }
  assert("관계 규칙을 안 거친 구조층은 칸이 없다 · .selab 텍스트는 종전 그대로",
    relationDiagramOf(coarsenStructure(buildStructure(SAMPLE, OPTIONS))) === null && renderSelab("n", "a.sysml").includes('"presentation": {}'));
  const subRoot = fs.mkdtempSync(path.join(os.tmpdir(), "c2b-subsystem-"));
  try {
    const r = convertFolder(SAMPLE, { ...OPTIONS, outDir: subRoot, unit: "subsystem" });
    const selab = JSON.parse(fs.readFileSync(r.files.selab, "utf8"));
    const sysml = fs.readFileSync(r.files.sysml, "utf8");
    assert("--subsystem 산출 — 이름 _sv_subsystem · .selab 표현에 관계도 칸(머리줄 포함)",
      path.basename(r.files.sysml) === "sample_sv_subsystem.sysml" && /이해 뷰/.test(selab.representations[0].presentation.relationDiagram?.header || ""));
    assert(".sysml 은 평범한 SysML — 관계도 꼬리표·메타데이터 정의를 쓰지 않는다", !/C2B|metadata def/.test(sysml));
    const subL0 = validateStructure(r.structure, { inputDir: SAMPLE });
    assert("서브시스템 구조층도 L0 를 통과한다", subL0.pass, subL0.checks.filter((c) => !c.pass).map((c) => `${c.id}:${c.examples[0]}`).join(" / "));
  } finally {
    fs.rmSync(subRoot, { recursive: true, force: true });
  }

  console.log("\n\x1b[1m[10] 서브시스템 관계도 AI 보강 — 블록 책임 · 핵심 개념 · 선 목적(규칙 2 · 6, 가짜 LLM)\x1b[0m");
  {
    const RE = require("../lib/relationEnrich");
    // 파일 단위 사실: a 의 파일이 b 의 전역 SELAB.B.Foo 를 두 번, b 의 파일이 c 의 c/util.js 를 가져다 쓴다
    const fileStructure = {
      blocks: [
        { path: "p/a/x.js", description: "앱 시작", exports: { commands: ["x.open"], messagesHandled: [] } },
        { path: "p/b/x.js", description: "그리기 엔진", exports: { commands: [], messagesHandled: ["save"] } },
        { path: "p/c/util.js", description: "유틸", exports: { commands: [], messagesHandled: [] } },
      ],
      sidecar: {
        globalRefs: [{ from: "p/a/x.js", to: "p/b/x.js", name: "SELAB.B.Foo" }, { from: "p/a/x.js", to: "p/b/x.js", name: "SELAB.B.Bar" }],
        internalImports: [{ from: "p/b/x.js", spec: "../c/util", line: 1 }],
      },
    };
    const facts = RE.relationFacts(sub, fileStructure);
    const fb = (p) => facts.blocks.find((b) => b.path === p);
    assert("사실 — 바깥이 쓰는 이름(전역 끝 이름 · 가져다 쓴 파일), 머리 주석 · 명령 · 메시지", fb("p/b").usedByOutside.join(",") === "Bar,Foo" && fb("p/c").usedByOutside[0] === "util"
      && fb("p/a").commands[0] === "x.open" && fb("p/b").messages[0] === "save" && fb("p/a").headers[0] === "앱 시작", JSON.stringify(facts.blocks));
    // 한 방향뿐인 인터페이스(direction 없음)는 아이템의 출발→도착으로 AI 에 건넨다 — 이름순 ends 로 건네면 거꾸로다(2026-11-09)
    {
      const one = { ...sub, interfaces: [{ channel: "VS Code 명령", ends: ["external:ext", "file:p/a"], items: [{ name: "c.run", from: "file:p/a", to: "external:ext" }], relation: { width: 1 } }] };
      const ln = RE.relationFacts(one, fileStructure).lines.find((l) => l.kind === "VS Code 명령");
      assert("한 방향 인터페이스 사실의 출발·도착은 아이템 방향(이름순 끝 쌍이 아님)", ln && ln.from === "p/a" && ln.to === "ext", JSON.stringify(ln));
    }
    const cored = RE.attachCoreConcepts(sub, facts);
    assert("핵심 개념은 AI 없이 붙는다 · 렌더 블록 줄에 「핵심 …」", cored.blocks.find((b) => b.path === "p/b").coreConcepts.join(",") === "Bar,Foo"
      && relationDiagramOf(cored).blocks["Code-to-x::x::p/b"].lines.some((t) => t === "핵심 Bar, Foo"));
    const lineIdOf = (from, to) => facts.lines.find((l) => l.from === from && l.to === to).id;
    const answer = (over = {}) => JSON.stringify({
      // AI 가 mixed 를 보내도 읽지 않아야 한다 — 일부러 섞어 보낸다
      blocks: facts.blocks.map((b) => ({ id: b.id, responsibility: b.path === "p/b" ? "그리기 엔진" : b.path === "p/c" ? "" : "앱 시작", mixed: true, evidence: b.path === "p/b" ? ["그리기 엔진"] : ["없는이름"] })),
      lines: facts.lines.map((l) => (l.wide
        ? { id: l.id, purposes: ["저장 요청", "준비 알림"], evidence: ["save"] }
        : { id: l.id, purpose: l.id === lineIdOf("p/a", "p/b") ? (over.long ? "아주아주아주아주아주아주긴목적문구" : "엔진 호출") : "", mixed: true, evidence: ["p/a"] })),
    });
    let calls = 0;
    const llm = async () => { calls++; return calls === 1 && answerLong ? answer({ long: true }) : answer(); };
    let answerLong = true;
    const r1 = await RE.enrichRelations(cored, facts, { llm, model: "fake" });
    const e = r1.enriched;
    const ab = e.dependencies.find((d) => d.from === "p/a" && d.to === "p/b");
    assert("15자 넘는 목적은 위반으로 1회 다시 부른다", calls === 2 && r1.record.attempts.length === 2 && /15자/.test(r1.record.attempts[0].errors.join(" ")));
    assert("선 라벨 = 「목적 (폭)」 · AI 가 비우고 mixed 를 보내도 로직 라벨이 남는다(섞임으로 바뀌지 않음)",
      ab.relation.label === "엔진 호출 (21)" && e.dependencies.find((d) => d.from === "p/b" && d.to === "p/a").relation.label === "(17)" && !e.dependencies.some((d) => d.relation.mixed));
    assert("근거가 입력에 없는 책임은 「(검토 필요)」 · AI 가 비운 책임은 그대로 비고 「섞임」을 지어내지 않는다",
      e.blocks.find((b) => b.path === "p/a").responsibility === "앱 시작 (검토 필요)" && e.blocks.find((b) => b.path === "p/b").responsibility === "그리기 엔진"
      && !e.blocks.find((b) => b.path === "p/c").responsibility && !e.blocks.some((b) => b.responsibilityMixed));
    assert("넓은 선(갈래 셋 이상)은 wide 로 표시해 묻고, 라벨은 대표 용도 「가 · 나 (폭)」",
      facts.lines.some((l) => l.wide) && /"wide":true/.test(RE.buildRelationEnrichmentRequest(facts).user)
      && e.interfaces.find((i) => i.relation.wide).relation.label === "저장 요청 · 준비 알림 (3)", e.interfaces.map((i) => i.relation.label).join(" / "));
    {
      const wideId = facts.lines.find((l) => l.wide).id;
      const bad = (purposes) => RE.validateRelationEnrichment({ blocks: [], lines: [{ id: wideId, purposes, evidence: ["save"] }] }, facts).errors.some((x) => x.includes(wideId));
      assert("대표 용도는 2~3개 · 각 한글 10자 이하 — 하나뿐 · 넷 · 영문 이름 · 너무 긴 말은 위반",
        bad(["저장"]) && bad(["가", "나", "다", "라"]) && bad(["saveModel", "로드"]) && bad(["아주아주아주긴용도이름이다", "저장"]) && !bad(["모델 CRUD", "토스트 표시"]));
    }
    assert("보강은 블록·선을 바꾸지 않는다 · 머리줄에 검토 · 답 없음 수", e.dependencies.length === cored.dependencies.length && e.interfaces.length === cored.interfaces.length
      && /검토 필요 1 · 답 없음/.test(e.relationSummary.header) && !/미보강/.test(e.relationSummary.header), e.relationSummary.header);
    assert("입력과 라벨을 함께 남긴다(규칙 6)", r1.record.inputs.lines.length === facts.lines.length && r1.record.inputs.blocks.length === facts.blocks.length);
    answerLong = false;
    const r2 = await RE.enrichRelations(cored, facts, { llm, model: "fake", cached: r1.record });
    assert("같은 입력이면 지난 결과를 재사용한다(LLM 안 부름)", r2.reused && calls === 2 && JSON.stringify(r2.enriched) === JSON.stringify(e));
    // 블록 · 선 단위 기억(2026-11-09) — 판이 달라도 사실이 같은 블록 · 선은 같은 글, 바뀐 것만 다시 묻는다
    {
      const mem = r1.memory;
      let asked = null;
      const spy = async ({ user }) => { asked = JSON.parse(user.slice(user.indexOf("{"), user.lastIndexOf("}") + 1)); return JSON.stringify({ blocks: asked.blocks.map((b) => ({ id: b.id, responsibility: "다른 말", evidence: [] })), lines: asked.lines.map((l) => ({ id: l.id, purpose: "다른 말", evidence: [] })) }); };
      const r3 = await RE.enrichRelations(cored, facts, { llm: spy, model: "fake", memory: mem });
      const ab3 = r3.enriched.dependencies.find((d) => d.from === "p/a" && d.to === "p/b");
      assert("기억에 있는 블록 · 선은 AI 에 다시 묻지 않고 같은 글을 쓴다(통째 재사용 없이도)",
        ab3.relation.label === "엔진 호출 (21)" && r3.enriched.blocks.find((b) => b.path === "p/b").responsibility === "그리기 엔진"
        && r3.record.memory.blocksRemembered === 2 && r3.record.memory.linesRemembered === 2, JSON.stringify(r3.record.memory));
      assert("빈 답은 기억하지 않는다 — 다음 판에 그것만 다시 묻는다",
        asked && asked.blocks.length === 1 && asked.lines.length === facts.lines.length - 2, JSON.stringify(asked && { b: asked.blocks.length, l: asked.lines.length }));
      const other = await RE.enrichRelations(cored, facts, { llm: spy, model: "다른 모델", memory: mem });
      assert("모델이 다르면 기억을 쓰지 않는다", other.record.memory.blocksRemembered === 0 && other.record.memory.linesRemembered === 0);
    }
  }

  console.log("\n\x1b[1m[12] 계층 순위 정책 — 위반 · 순환(규칙 4 · 12, 2026-11-06)\x1b[0m");
  {
    // 순위: c(안쪽) < b < a(바깥). 바깥 → 안쪽(a→b · b→c)은 정상, 안쪽 → 바깥(b→a · c→a)은 위반.
    const ranked = applyRelationRules(folderStructure, { layers: [["p/c"], ["p/b"], ["p/a"]] });
    const rdep = (from, to) => ranked.dependencies.find((d) => d.from === from && d.to === to);
    assert("안쪽 순위가 바깥쪽을 쓰면 위반 — b→a · c→a 빨강(violation), a→b 는 회색",
      rdep("p/b", "p/a")?.relation.red === "violation" && rdep("p/c", "p/a")?.relation.red === "violation" && !rdep("p/a", "p/b")?.relation.red);
    assert("위반이 낀 순환은 따로 고르지 않는다 — b→c(1)는 이제 빨강이 아니라 폭 2 이하로 숨는다",
      !rdep("p/b", "p/c") && ranked.sidecar.hiddenRelations.some((h) => h.from === "B:p/b" && h.to === "B:p/c"));
    assert("머리줄 · 순위 기록", /순위 선언\(3층\) · 위반 2 · 순환 0/.test(ranked.relationSummary.header) && ranked.relationSummary.ranks["p/a"] === 3, ranked.relationSummary.header);
    const bandRanks = relationDiagramOf(ranked).ranks;
    assert("그림 칸 띠 순위 — 블록은 정책 순위 그대로, 우리 쪽이 쓰기만 하는 밖 블록(ext)은 가장 안쪽 아래(0)",
      bandRanks["Code-to-x::x::p/a"] === 3 && bandRanks["Code-to-x::x::p/c"] === 1 && bandRanks["Code-to-x::ext"] === 0, JSON.stringify(bandRanks));
    const sendsIn = applyRelationRules({ ...folderStructure, interfaces: [{ channel: "웹뷰 메시지", ends: ["external:host", "file:p/a"],
      items: ["e1", "e2", "e3"].map((n) => item(n, "external:host", "file:p/a")) }], externals: [...folderStructure.externals, { id: "SX-003", name: "host", kind: "host" }] },
    { layers: [["p/c"], ["p/b"], ["p/a"]] });
    assert("그림 칸 띠 순위 — 우리 쪽으로 건네기만 하는 밖 블록(host)은 가장 바깥 위(최대 + 1)", relationDiagramOf(sendsIn).ranks["Code-to-x::host"] === 4, JSON.stringify(relationDiagramOf(sendsIn).ranks));
    // 같은 층 안에서 도는 순환은 위반이 없으니 가장 좁은 선이 빨강(순환)
    const same = applyRelationRules(folderStructure, { layers: [["p/a", "p/b"], ["p/c"]] });
    const sdep = (from, to) => same.dependencies.find((d) => d.from === from && d.to === to);
    assert("같은 층끼리 도는 순환은 가장 좁은 선이 빨강(cycle) · 안쪽→바깥은 위반", sdep("p/b", "p/a")?.relation.red === "cycle" && sdep("p/b", "p/c")?.relation.red === "violation");
    let threw = 0;
    for (const bad of [{ layers: "x" }, { layers: [["p/a"], ["p/a"]] }, { layers: [[1]] }]) {
      try { applyRelationRules(folderStructure, bad); } catch { threw++; }
    }
    assert("정책 형식이 틀리면 조용히 버리지 않고 예외(목록 아님 · 같은 폴더 두 번 · 문자열 아님)", threw === 3);
    let missing = false;
    try { convertFolder(SAMPLE, { ...OPTIONS, outDir: os.tmpdir(), unit: "subsystem", policy: path.join(os.tmpdir(), "없는-정책-c2b.json") }); } catch { missing = true; }
    assert("--policy 로 준 파일이 없으면 멈춘다", missing);
  }

  console.log("\n\x1b[1m[11] 가져다 쓰는 이름 추출 — 선의 폭 재료(규칙 5, 2026-11-06)\x1b[0m");
  {
    const { extractFacts } = require("../lib/extractJs");
    const src = [
      "import { alpha, beta as b2 } from './a';",
      "import Def from './d';",
      "import * as NS from './n';",
      "export { reexp } from './r';",
      "const { c1, c2: renamed } = require('./c');",
      "const whole = require('./w');",
      "const picked = require('./p').pick;",
      "const lone = require('./l');",
      "import './side';",
      "// const { ghost } = require('./ghost');",
      "NS.one(); NS.two; whole.w1(); whole?.w2; Def.dd; other.whole.nope;",
    ].join("\n");
    const by = Object.fromEntries(extractFacts(src).imports.map((i) => [i.value, (i.names || []).join(",")]));
    assert("이름 꼴 — {a, b as c} · default · * as ns · export from · {a, b: c} = require · x = require · require().p",
      by["./a"] === "alpha,beta" && by["./d"] === "dd" && by["./n"] === "one,two" && by["./r"] === "reexp" && by["./c"] === "c1,c2"
      && by["./w"] === "w1,w2" && by["./p"] === "pick", JSON.stringify(by));
    assert("이름을 못 찾으면 빈 목록 · 다른 객체의 같은 이름 속성(other.whole.nope)은 세지 않는다 · 주석 속 require 는 안 잡는다",
      by["./l"] === "" && by["./side"] === "" && !/nope/.test(by["./w"]) && !("./ghost" in by), JSON.stringify(by));
  }

  console.log("\n\x1b[1m[13] tree-sitter 추출기(비교군 B, 2026-11-16) — 같은 모양 · 가짜 사실 없음 · 놓친 꼴 잡기\x1b[0m");
  {
    const { resolveExtractor, prepareExtractor } = require("../lib/extractors");
    let early = false;
    try {
      resolveExtractor("tree-sitter");
    } catch (e) {
      early = /prepareExtractor/.test(e.message);
    }
    assert("파서를 불러오기 전에 고르면 정규식으로 넘어가지 않고 멈춘다", early);
    let bad = false;
    try {
      resolveExtractor("nope");
    } catch (e) {
      bad = /regex · tree-sitter/.test(e.message);
    }
    assert("모르는 추출기 이름은 멈춘다", bad);
    assert("기본 추출기는 tree-sitter 다(2026-11-16 결정)", require("../lib/extractors").DEFAULT_EXTRACTOR === "tree-sitter");

    const info = (await prepareExtractor("tree-sitter")).info;
    assert("추출기 정보에 이름·판이 있다", info.name === "tree-sitter" && info["web-tree-sitter"] && info["tree-sitter-wasms"], JSON.stringify(info));
    const B = (src, file = "x.js") => require("../lib/extractTs").extractFacts(src, { file });
    const A = (src) => require("../lib/extractJs").extractFacts(src);
    const vals = (list) => list.map((x) => x.value).join(",");

    const sB = buildStructure(SAMPLE, { ...OPTIONS, extractor: "tree-sitter" });
    assert("표본 폴더 — A 와 같은 인터페이스·아이템", JSON.stringify(sB.interfaces) === JSON.stringify(s.interfaces), JSON.stringify(sB.interfaces));
    assert("구조층에 추출기가 남는다(A=regex · B=tree-sitter)", s.extractor.name === "regex" && sB.extractor.name === "tree-sitter");

    const importSrc = [
      "import { alpha, beta as b2 } from './a';", "import Def from './d';", "import * as NS from './n';", "export { reexp } from './r';",
      "const { c1, c2: renamed } = require('./c');", "const whole = require('./w');", "const picked = require('./p').pick;", "const lone = require('./l');",
      "import './side';", "// const { ghost } = require('./ghost');", "NS.one(); NS.two; whole.w1(); whole?.w2; Def.dd; other.whole.nope;",
    ].join("\n");
    const namesOf = (facts) => JSON.stringify(facts.imports.map((i) => [i.value, (i.names || []).join(",")]).sort());
    assert("가져오기·이름 — A 와 같다(정규식 [11] 과 같은 입력, 순서 무관 — B 는 줄 순서)", namesOf(B(importSrc)) === namesOf(A(importSrc)), namesOf(B(importSrc)));
    assert("TypeScript 문법 — import type · import x = require", vals(B("import type { T } from './t';\nimport fs = require('fs');\n", "x.ts").imports) === "./t,fs");

    const fake = [
      "if (item.type === 'package') {}",
      "switch (outcome.status) { case 'empty': break; }",
      "const script = `window.addEventListener('message', e => { if (e.data?.type === 'inString') {} }); ns.Editor.post({ type: 'sentInString' });`;",
      "// postMessage({ type: 'inComment' });",
    ].join("\n");
    assert("가짜 사실 — 메시지 아닌 .type · 다른 switch · 문자열·주석 속 코드는 B 에서 사실이 아니다",
      B(fake).receives.length === 0 && B(fake).sends.length === 0, JSON.stringify([B(fake).receives, B(fake).sends]));
    assert("(대조) A 는 같은 입력에서 가짜 수신·송신을 낸다", A(fake).receives.length >= 2 && A(fake).sends.length >= 1);

    assert("옵셔널 체이닝 송신 — panel.webview?.postMessage?.({ type }) · ns.Editor?.post?.({ type })",
      vals(B("panel.webview?.postMessage?.({ type: 'locks' });\nns.Editor?.post?.({ type: 'go' });").sends) === "locks,go");

    const recv = [
      "webview.onDidReceiveMessage((message) => { switch (message.type) { case 'ready': break; } });",
      "window.addEventListener('message', (event) => { const msg = (event && event.data) || {}; if (msg.type !== 'skip') {} if (item.type === 'nope') {} });",
      "const KINDS = new Set(['k1', 'k2']);",
      "function handleMutation(message) { if (KINDS.has(message.type)) {} if (['i1'].includes(message.type)) {} }",
      "function onPanelMessage(raw) { const parsed = parseWebviewMessage(raw); const m = parsed.message; if (m.type === 'parsed') {} const { type } = raw; if (type == 'destructured') {} }",
    ].join("\n");
    const r = B(recv);
    assert("수신 — 처리 함수 인자의 switch · event.data · !== · Set.has · includes · 해석 함수 결과 · 꺼낸 type",
      vals(r.receives) === "ready,skip,k1,k2,i1,parsed,destructured" && r.receivesMessages === true, vals(r.receives));

    const tsAs = [
      "window.addEventListener('message', (event) => {",
      "  const data = event.data as ToWebviewMessage.Type;",
      "  switch (data.type) { case 'updateView': break; }",
      "  const m = (event.data satisfies Msg)!;",
      "  if (m.type === 'scroll') {}",
      "});",
    ].join("\n");
    assert("TypeScript 형 단언(as · satisfies · !)을 벗겨 메시지 값 추적을 잇는다(selab-ide 일반화 실측)",
      vals(B(tsAs, "x.ts").receives) === "updateView,scroll", vals(B(tsAs, "x.ts").receives));

    assert("보내는 함수의 message 매개변수는 수신이 아니다 — post(message) · request(message) · watchNavigationRequest(message)",
      B([
        "function post(message) { if (message.type === 'a') {} }",
        "function request(message, b) { if (message.type === 'b') {} }",
        "function watchNavigationRequest(message) { if (message.type === 'c') {} }",
      ].join("\n")).receives.length === 0);

    const cmd = [
      "const K = Object.freeze({ start: 'pkg.link.start', state: 'pkg.link.getState' });",
      "commands.registerCommand(K.start, () => {});",
      "vscode.commands.executeCommand(K.state);",
    ].join("\n");
    const c = B(cmd);
    assert("같은 파일 상수 명령 — registerCommand(K.start)·executeCommand(K.state) 를 문자열로 푼다",
      vals(c.commandsRegistered) === "pkg.link.start" && vals(c.commandsExecuted) === "pkg.link.getState" && c.commandConstants.length === 0, JSON.stringify(c));
    assert("(대조) A 는 선언만 된 상수(getState)까지 등록 후보로 본다", vals(A(cmd).commandConstants).includes("pkg.link.getState"));
    const loop = "const IDS = { a: 'pkg.x.one' };\nfor (const id of Object.values(IDS)) commands.registerCommand(id, () => {});";
    assert("못 푸는 등록(registerCommand(id))은 A 와 같이 상수 후보로 넘긴다", vals(B(loop).commandConstants) === "pkg.x.one");

    const glob = [
      "const ns = (window.SELAB = window.SELAB || {});",
      "ns.MxGraph = ns.MxGraph || {};",
      "ns.MxGraph.Fold = function () {};",
      "const DS = window.SELAB?.Editor?.config;",
      "DS.size; window.innerWidth; window.Other.thing();",
      "const s = 'ns.InString.x';",
    ].join("\n");
    const gA = A(glob);
    const gB = B(glob);
    assert("전역 이름 공간 — 정의·사용 경로가 A 와 같다(문자열 속은 빠진다)",
      vals(gB.globalDefines) === vals(gA.globalDefines) && vals(gB.globalUses) === vals(gA.globalUses.filter((u) => !u.value.includes("InString"))),
      JSON.stringify([gB.globalDefines, gB.globalUses, gA.globalUses]));
    assert("VS Code 이벤트 — A 와 같다", vals(B("vscode.workspace.onDidChangeTextDocument(f);\nvscode.workspace.createFileSystemWatcher('**');").hostEvents) === "workspace.onDidChangeTextDocument,workspace.createFileSystemWatcher");
    assert("결정성 — 같은 본문이면 같은 사실", JSON.stringify(B(recv)) === JSON.stringify(B(recv)) && JSON.stringify(B(cmd)) === JSON.stringify(B(cmd)));

    // P4 — 문자열에 심은 웹뷰 스크립트
    const html = [
      "function html(nonce, data) {",
      "  return `<html><script nonce=\"${nonce}\">",
      "    const vscode = acquireVsCodeApi();",
      "    const data = ${JSON.stringify(data)};",
      "    window.addEventListener('message', (e) => { if (e.data.type === 'filesResult') {} });",
      "    vscode.postMessage({ type: 'create' });",
      "  </script></html>`;",
      "}",
    ].join("\n");
    const em = B(html).embeddedWebview;
    assert("심은 스크립트 — 송수신을 웹뷰 쪽 칸(embeddedWebview)에 줄 번호와 함께 담고, 바깥 사실에는 넣지 않는다",
      em && vals(em.sends) === "create" && em.sends[0].line === 6 && vals(em.receives) === "filesResult" && em.receives[0].line === 5
      && B(html).sends.length === 0 && B(html).receives.length === 0, JSON.stringify(B(html)));
    const emDir = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-em-"));
    try {
      fs.mkdirSync(path.join(emDir, "src"));
      fs.writeFileSync(path.join(emDir, "src", "wizardHtml.js"), html);
      fs.writeFileSync(path.join(emDir, "src", "extension.js"), [
        "const vscode = require('vscode');",
        "panel.webview.onDidReceiveMessage((message) => { if (message.type === 'create') {} });",
        "panel.webview.postMessage({ type: 'filesResult' });",
      ].join("\n"));
      const sem = buildStructure(emDir, { ...OPTIONS, extractor: "tree-sitter" });
      const its = sem.interfaces.flatMap((i) => i.items.map((it) => `${it.name}:${it.from.slice(5)}→${it.to.slice(5)}`)).sort();
      assert("심은 스크립트는 담은 파일이 확장 쪽 폴더여도 웹뷰 쪽으로 짝짓는다", JSON.stringify(its) === JSON.stringify(["create:src/wizardHtml.js→src/extension.js", "filesResult:src/extension.js→src/wizardHtml.js"]), JSON.stringify(its));
      const semA = buildStructure(emDir, OPTIONS);
      assert("(대조) A 는 같은 폴더에서 짝을 못 찾는다(같은 쪽 · 문자열 속 수신)", semA.interfaces.filter((i) => i.channel === "웹뷰 메시지").length === 0);
    } finally {
      fs.rmSync(emDir, { recursive: true, force: true });
    }
  }

  console.log("\n\x1b[1m[14] 구문 오류를 조용히 버리지 않는다(2026-11-16) — tree-sitter 는 parseIssues · regex 는 칸 없음\x1b[0m");
  {
    const { validateStructure } = require("../lib/validate");
    const { spawnSync } = require("child_process");
    const errDir = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-err-"));
    try {
      fs.mkdirSync(path.join(errDir, "src"));
      fs.writeFileSync(path.join(errDir, "src", "ok.js"), "const a = require('./broken');\nmodule.exports = { a };\n");
      fs.writeFileSync(path.join(errDir, "src", "broken.js"), "function f( {\n  postMessage({ type: 'x' };\n}}}\nconst = ;\n");
      const sT = buildStructure(errDir, { ...OPTIONS, extractor: "tree-sitter" });
      const pi = sT.sidecar.parseIssues;
      assert("tree-sitter — 깨진 파일만 parseIssues 에 경로·오류 수로 남는다", Array.isArray(pi) && pi.length === 1 && pi[0].path === "src/broken.js" && pi[0].syntaxErrors > 0, JSON.stringify(pi));
      const sR = buildStructure(errDir, OPTIONS);
      assert("regex — 구조층에 parseIssues 칸이 아예 없다(출력 불변)", !("parseIssues" in sR.sidecar) && !JSON.stringify(sR).includes("parseIssues"));
      const clean = buildStructure(SAMPLE, { ...OPTIONS, extractor: "tree-sitter" });
      assert("tree-sitter — 오류 없는 폴더는 빈 목록(칸은 있다)", Array.isArray(clean.sidecar.parseIssues) && clean.sidecar.parseIssues.length === 0, JSON.stringify(clean.sidecar.parseIssues));
      const l0 = validateStructure(sT, { inputDir: errDir });
      assert("새 칸이 있어도 L0 검증이 깨지지 않는다", l0.checks.every((c) => c.pass), JSON.stringify(l0.checks.filter((c) => !c.pass)));
      assert("폴더 단위 개요에도 parseIssues 가 이어진다", JSON.stringify(coarsenStructure(sT).sidecar.parseIssues) === JSON.stringify(pi));
      const out = path.join(errDir, "out");
      const run = (extra) => spawnSync(process.execPath, [path.join(__dirname, "..", "scripts", "code2block.js"), errDir, "--out", out, "--no-workspace-scan", "--workspace-root", out, ...extra], { encoding: "utf8" });
      const outT = run(["--extractor", "tree-sitter"]);
      const outR = run(["--extractor", "regex"]);
      assert("요약 — tree-sitter 는 「구문 오류 파일 1」 줄을 낸다 · regex 는 내지 않는다",
        outT.status === 0 && /구문 오류 파일 1 .*src\/broken\.js/.test(outT.stdout) && outR.status === 0 && !/구문 오류/.test(outR.stdout), outT.stdout + outT.stderr + outR.stderr);
    } finally {
      fs.rmSync(errDir, { recursive: true, force: true });
    }
  }

  // ── [RQ1] 층별 수치(L1·L2·L3)와 결함 주입 정의 — EX 없이 도는 순수 함수만 본다(2026-11-16)
  console.log("\n\x1b[1m[15] RQ1 층별 수치 · 결함 주입\x1b[0m");
  {
    const batch = require("../scripts/code2block-batch");
    const out = [
      "===== x.sysml",
      "진단 3건",
      "  [오류] 5행 expected '}', found end of file",
      "  [경고] 6행 뭔가",
      "  [힌트] 7행 Unresolved reference: 'puid'",
      "화면 블록 4개 · 보더노드 2개",
      "화면 엣지 1개",
      "화면에 안 나온 요소 1개 · 칸에 흡수돼 안 보이는 항목 2개 · 사라진 관계 2개",
      "  요소: ActionUsage a::b",
      "  사라진 관계: flow a → b — 끝점이 화면 셀이 아니다(a)",
      "  (참고) 사용 블록으로 투영: interface A::Port → A::Port → A::Port → B::Port",
    ].join("\n");
    const p = batch.parseProbeOutput(out);
    assert("프로브 출력에서 L1 — 진단 수·오류·경고·힌트를 가른다", p.L1.diagnostics === 3 && p.L1.errors === 1 && p.L1.warnings === 1 && p.L1.hints === 1 && !p.L1.unreceived, JSON.stringify(p.L1));
    assert("프로브 출력에서 L3 — 사라진 요소 = 화면에 안 나온 요소 + 사라진 관계 · 화면 블록 · (참고) 줄", p.L3.lost === 3 && p.L3.screenBlocks === 4 && p.L3.lostDetails.length === 2 && p.L3.references.length === 1, JSON.stringify(p.L3));
    const u = batch.parseProbeOutput("===== x.sysml\n진단 미수신 — LSP 가 이 파일의 진단을 보내지 않았다(「진단 0건」이 아니다)\n");
    assert("진단 미수신은 「진단 0건」 과 다르다 — diagnostics null · unreceived", u.L1.unreceived && u.L1.diagnostics === null && u.L3.lost === null, JSON.stringify(u));

    const graph = {
      nodes: [{ id: "R", kind: "Package" }, { id: "R::A", kind: "PartUsage" }, { id: "R::B", kind: "PartUsage" }, { id: "R::A::act", kind: "ActionUsage" }],
      edges: [
        { id: "c1", kind: "containment", source: "R", target: "R::A" },
        { id: "keep", kind: "interface", source: "R::A::Port", target: "R::B::Port" },
        { id: "dup", kind: "interface", source: "R::A::Port", target: "R::B::Port" },
        { id: "proj", kind: "connection", source: "R::A", target: "R::B" },
        { id: "succ", kind: "succession", source: "R::A", target: "R::B" },
        { id: "loop", kind: "interface", source: "R::A::Port", target: "R::A::Port" },
        { id: "attr", kind: "connection", source: "R::A::puid", target: "R::B::puid" },
        { id: "merged", kind: "flow", source: "R::A::Port", target: "R::B::Port" },
      ],
    };
    const model = {
      nodes: [{ id: "R::A", borderNodes: [{ id: "R::A::Port" }] }, { id: "R::B", borderNodes: [{ id: "R::B::Port" }] }],
      edges: [{ id: "keep" }, { id: "keep~2" }, { id: "dup~x" }, { id: "typed-interface:proj", data: { inheritedFrom: "proj" } }, { id: "block-containment:R->R::A", kind: "containment" }],
    };
    const d = batch.l2Drops(graph, model);
    const reasons = Object.fromEntries(d.droppedRelations.map((e) => [e.id, e.reason]));
    assert("L2 — 그대로·~접미·투영(inheritedFrom)으로 남은 관계와 소유 관계는 버림이 아니다", !reasons.keep && !reasons.dup && !reasons.proj && !reasons.c1, JSON.stringify(reasons));
    assert("L2 — 버린 관계를 사유별로 가른다(종류 · 자기 자신 · 끝점 · 합쳐짐)",
      reasons.succ === "블록 에디터가 그리지 않는 관계 종류" && reasons.loop === "자기 자신을 잇는 관계" && reasons.attr === "끝점이 블록·포트로 남지 않는다" && /합쳐졌다/.test(reasons.merged || "") && d.droppedRelations.length === 4,
      JSON.stringify(reasons));
    assert("L2 — 블록으로 안 남은 요소(action)를 따로 센다(루트 패키지는 빼고)", d.droppedNodes.length === 1 && d.droppedNodes[0].id === "R::A::act", JSON.stringify(d.droppedNodes));

    assert("층별 칸 — 프로브를 안 돌렸으면 모두 null", Object.values(batch.layerCells({ L0: {} })).every((v) => v === null));
    const cells = batch.layerCells({ L3: { lost: 2, L1: { pass: false, errors: 1, unreceived: false } }, L2: { pass: false, droppedRelations: 3 } });
    assert("층별 칸 — L1 오류 · L2 버린 관계 · L3 사라진 요소를 따로 낸다", cells.L1 === false && cells.L1Errors === 1 && cells.L2Dropped === 3 && cells.L3Lost === 2, JSON.stringify(cells));
    const md = batch.summaryMarkdown([{ input: "x", units: { file: { blocks: 1, externals: 0, interfaces: 0, items: 0, dependencies: 0, unpairedSends: 0, unpairedReceives: 0, unresolvedCommands: 0, L0: true, L0Failed: [], L3: true, edges: 0, lostRelations: 0, ...cells } } }], { extractor: "regex", probe: true });
    const header = md.split("\n").find((l) => l.startsWith("| 입력"));
    assert("summary.md — 기존 칸은 그 순서 그대로, 층별 칸은 뒤에 붙인다", /\| L0 \| L3 \| 화면 엣지 \| 사라진 관계 \| L1 진단 오류 \| LC 수 어긋남 \| LS 구조 어긋남 \| L2 버린 관계 \| L3 사라진 요소 \|$/.test(header) && md.includes("| ✗ 1 | — | — | ✗ 3 | ✗ 2 |"), header);

    // LS — 구조 동등(같은 수여도 끝점·방향·이름이 바뀌면 잡는다)
    const lsSt = { unit: "file", interfaces: [{ ends: ["file:src/a.js", "external:VS Code 호스트"], items: [{ name: "x.run", from: "file:src/a.js", to: "external:VS Code 호스트" }] }], dependencies: [] };
    const rel = batch.expectedRelations(lsSt);
    const qn = (b) => (b.includes("/") ? `Code-to-app::app::${b.split("/").join("::")}::Port` : `Code-to-app::${b}::Port`);
    const g0 = { edges: [{ kind: "interface", source: qn("VS Code 호스트"), target: qn("src/a.js") }, { kind: "flow", label: "x.run", source: qn("src/a.js"), target: qn("VS Code 호스트") }] };
    assert("LS — 포트 QN 을 블록 경로로 되돌린다(파일 · 바깥 블록)", batch.blockOfQn("Code-to-app::app::src::a.js::Port_2", "app") === "src/a.js" && batch.blockOfQn("Code-to-app::VS Code 호스트::Port", "app") === "VS Code 호스트");
    assert("LS — 구조층과 같으면 통과(인터페이스 끝 순서는 보지 않는다)", batch.structureCheck(g0, rel, "app").pass === true, JSON.stringify(batch.structureCheck(g0, rel, "app")));
    const rev = { edges: [g0.edges[0], { ...g0.edges[1], source: g0.edges[1].target, target: g0.edges[1].source }] };
    const ren = { edges: [g0.edges[0], { ...g0.edges[1], label: "x.run_x" }] };
    assert("LS — 수는 같아도 흐름 방향을 뒤집거나 이름을 바꾸면 잡는다(LC 는 못 잡음)", batch.structureCheck(rev, rel, "app").pass === false && batch.structureCheck(ren, rel, "app").pass === false && batch.countCheck(rev, batch.expectedCounts({ ...lsSt, blocks: [], externals: [] })).diffs.every((d) => d.kind === "parts"),
      JSON.stringify([batch.structureCheck(rev, rel, "app"), batch.structureCheck(ren, rel, "app")]));
    assert("LS — 폴더 단위는 대상 밖(null)", batch.expectedRelations({ ...lsSt, unit: "folder" }) === null);

    // LC — 구조층 수 ↔ 언어 서버 그래프 수
    const st = { unit: "file", blocks: [{}, {}], externals: [{}], interfaces: [{ items: [{}, {}] }, { items: [{}] }], dependencies: [{}] };
    const exp = batch.expectedCounts(st);
    assert("LC — 기대 수: part = 블록+외부 · interface · flow = 아이템 합 · dependency", JSON.stringify(exp) === JSON.stringify({ parts: 3, interfaces: 2, flows: 3, dependencies: 1, otherRelations: 0 }), JSON.stringify(exp));
    assert("LC — 서브시스템 관계도는 기대 수를 안 낸다(null)", batch.expectedCounts({ ...st, unit: "subsystem" }) === null);
    const g = {
      nodes: [{ kind: "Package" }, { kind: "PartUsage" }, { kind: "PartUsage" }, { kind: "PartUsage" }, { kind: "PortUsage" }],
      edges: [{ kind: "containment" }, { kind: "interface" }, { kind: "InterfaceUsage" }, { kind: "flow" }, { kind: "flow" }, { kind: "FlowConnectionUsage" }, { kind: "dependency" }],
    };
    const ok = batch.countCheck(g, exp);
    assert("LC — 수가 같으면 통과(종류 이름 대소문자 무관 · 소유 관계는 안 셈)", ok.pass === true && ok.diffs.length === 0, JSON.stringify(ok));
    const bad = batch.countCheck({ nodes: [...g.nodes, { kind: "PartUsage" }], edges: [...g.edges.slice(0, 5), { kind: "succession" }, { kind: "dependency" }] }, exp);
    const kinds = bad.diffs.map((x) => `${x.kind}:${x.expected}→${x.actual}`).sort();
    assert("LC — 어긋난 종류를 낱낱이 낸다(part 늘음 · flow 줄음 · 다른 관계 생김)", bad.pass === false && JSON.stringify(kinds) === JSON.stringify(["flows:3→2", "otherRelations:0→1", "parts:3→4"]), JSON.stringify(kinds));
    assert("LC — 기대 수가 없으면 판정하지 않는다(pass null)", batch.countCheck(g, null).pass === null);

    const faults = require("../scripts/code2block-faults");
    const { validateStructure } = require("../lib/validate");
    const base = buildStructure(SAMPLE, OPTIONS);
    assert("(결함 주입 전제) 기준 구조층은 L0 를 통과한다", validateStructure(base, { inputDir: SAMPLE }).pass);
    const wrong = faults.STRUCTURE_FAULTS.map((f) => {
      const v = validateStructure(f.apply(JSON.parse(JSON.stringify(base))), { inputDir: SAMPLE });
      const failedIds = v.checks.filter((c) => !c.pass).map((c) => c.id);
      return failedIds.includes(f.check) ? null : `${f.id}: ${failedIds.join(",") || "통과"}`;
    }).filter(Boolean);
    assert("구조층 결함은 각자 겨냥한 L0 검사(C2·C3·C4·C5·C7·C8)를 실패시킨다", wrong.length === 0 && faults.STRUCTURE_FAULTS.length >= 6, wrong.join(" / "));
    const text = renderSysml(base);
    const unchanged = faults.TEXT_FAULTS.filter((f) => f.apply(text) === text).map((f) => f.id);
    assert("텍스트 결함은 정상 .sysml 에서 닻을 찾아 모두 텍스트를 바꾼다", unchanged.length === 0 && faults.TEXT_FAULTS.length >= 8, unchanged.join(","));
    assert("텍스트 결함은 L1 · L2 · L3 를 모두 겨냥한다", ["L1", "L2", "L3"].every((l) => faults.TEXT_FAULTS.some((f) => f.expected === l)));
  }

  console.log("\n\x1b[1m[16] 절제 변형 B0(tree-sitter-parser, 2026-11-16) — 파서 효과만 남기고 추가 규칙을 끈다\x1b[0m");
  {
    const { prepareExtractor } = require("../lib/extractors");
    const ex0 = await prepareExtractor("tree-sitter-parser");
    assert("B0 추출기 정보 — 이름 · rules:false · 판", ex0.info.name === "tree-sitter-parser" && ex0.info.rules === false && ex0.info["web-tree-sitter"], JSON.stringify(ex0.info));
    const B0 = (src, file = "x.js") => ex0.extractFacts(src, file);
    const B = (src, file = "x.js") => require("../lib/extractTs").extractFacts(src, { file });
    const A = (src) => require("../lib/extractJs").extractFacts(src);
    const vals = (list) => list.map((x) => x.value).join(",");

    const fake = [
      "if (item.type === 'package') {}",
      "switch (outcome.status) { case 'empty': break; }",
      "const script = `window.addEventListener('message', e => { if (e.data?.type === 'inString') {} }); ns.Editor.post({ type: 'sentInString' });`;",
      "// postMessage({ type: 'inComment' });",
    ].join("\n");
    const f0 = B0(fake);
    assert("규칙 끔 — 메시지 아닌 .type 비교·다른 switch 의 case 는 A 처럼 수신으로 센다",
      vals(f0.receives) === "package,empty", vals(f0.receives));
    assert("파서 효과 — 문자열·주석 속 코드는 B0 에서도 사실이 아니다(A 는 낸다)",
      f0.sends.length === 0 && !vals(f0.receives).includes("inString") && vals(A(fake).receives).includes("inString") && A(fake).sends.length === 1, JSON.stringify(f0));
    assert("문맥 — 등록이 없는 파일은 receivesMessages false(문자열 속 addEventListener 는 등록이 아니다)",
      f0.receivesMessages === false && A(fake).receivesMessages === true);
    assert("파서 효과 — 옵셔널 체이닝 송신을 잡는다(A 는 놓친다)",
      vals(B0("panel.webview?.postMessage?.({ type: 'locks' });\nns.Editor?.post?.({ type: 'go' });").sends) === "locks,go"
      && A("panel.webview?.postMessage?.({ type: 'locks' });").sends.length === 0);

    const recv = [
      "webview.onDidReceiveMessage((message) => { switch (message.type) { case 'ready': break; } });",
      "if ('right' === x.type) {}",
      "if (y?.type != 'neq') {}",
      "const KINDS = new Set(['k1']);",
      "function handleMutation(message) { if (KINDS.has(message.type)) {} const { type } = message; if (type === 'destructured') {} }",
    ].join("\n");
    const r0 = B0(recv);
    assert("수신 — 파일 어디든 .type 비교(어느 쪽·!=) · case, includes/has·꺼낸 type 은 보지 않는다 · 등록 있으면 문맥 true",
      vals(r0.receives) === "ready,right,neq" && r0.receivesMessages === true, vals(r0.receives));
    assert("등록 꼴 — .onmessage = · addEventListener('message') 도 문맥이다",
      B0("worker.onmessage = (e) => {};").receivesMessages === true && B0("window.addEventListener('message', f);").receivesMessages === true
      && B0("window.addEventListener('click', f);").receivesMessages === false);

    const cmd = [
      "const K = Object.freeze({ start: 'pkg.link.start', state: 'pkg.link.getState' });",
      "commands.registerCommand(K.start, () => {});",
      "commands.registerCommand('pkg.lit.cmd', () => {});",
      "vscode.commands.executeCommand(K.state);",
      "vscode.commands.executeCommand('pkg.lit.run');",
    ].join("\n");
    const c0 = B0(cmd);
    assert("명령 — 상수를 풀지 않는다: 문자열 리터럴만 등록·호출, 문자열 아닌 등록이 있으면 파일 상수 전부가 후보(A 와 같다)",
      vals(c0.commandsRegistered) === "pkg.lit.cmd" && vals(c0.commandsExecuted) === "pkg.lit.run"
      && vals(c0.commandConstants) === vals(A(cmd).commandConstants) && vals(c0.commandConstants).includes("pkg.link.getState"), JSON.stringify(c0));

    const html = "function h(){ return `<script>const vscode = acquireVsCodeApi(); vscode.postMessage({ type: 'create' });</script>`; }";
    assert("HTML 문자열 재파싱 없음 — embeddedWebview 칸을 내지 않는다(B 는 낸다)", !B0(html).embeddedWebview && !!B(html).embeddedWebview);
    const glob = "const ns = (window.SELAB = window.SELAB || {});\nns.X = 1;\nconst t = window.SELAB.make();\nt.a.b;\nimport fs from 'fs';";
    const pick = (f) => JSON.stringify([f.globalDefines, f.globalUses, f.imports, f.hostEvents]);
    assert("파서 효과 칸(전역·가져오기·이벤트)은 B 와 같다", pick(B0(glob)) === pick(B(glob)), pick(B0(glob)));
    assert("기본값 불변 — rules 를 안 주면 B 와 같다", JSON.stringify(require("../lib/extractTs").extractFacts(recv, { file: "x.js", rules: true })) === JSON.stringify(B(recv)));
    const s0 = buildStructure(SAMPLE, { ...OPTIONS, extractor: "tree-sitter-parser" });
    assert("구조층에 B0 이름이 남는다", s0.extractor.name === "tree-sitter-parser" && s0.extractor.rules === false);
  }

  console.log("\n\x1b[1m[17] 정답 형식 v0.2 · 작성 시트(RQ2 준비, 2026-11-16 · evaluate.js · scripts/code2block-gold.js)\x1b[0m");
  {
    const { evaluateStructure: evalS, compareGolds: cmpG, checkGold: chkG } = require("../lib/evaluate");
    const gtool = require("../scripts/code2block-gold");
    const sv = buildStructure(SAMPLE, OPTIONS);
    const allItems = sv.interfaces.flatMap((i) => i.items.map((t) => ({ channel: i.channel, name: t.name, from: t.from, to: t.to, locations: t.evidence })));
    const g2 = { schema: "code-sv-gold-v0.2", input: "sample", author: "작성자 1", items: JSON.parse(JSON.stringify(allItems)) };
    assert("v0.2 정답 형식 검사 통과(구조층 아이템을 그대로 옮긴 것)", chkG(g2).length === 0, chkG(g2).join(" / "));
    const e2 = evalS(sv, g2);
    const channels = Object.keys(e2.byChannel).sort().join(",");
    assert("v0.2 정답이 구조층과 같으면 인터페이스·아이템·방향 아이템·채널별 모두 1",
      e2.interfaces.f1 === 1 && e2.items.f1 === 1 && e2.itemsDirected.f1 === 1 && channels === "VS Code 명령,VS Code 이벤트,웹뷰 메시지" && Object.values(e2.byChannel).every((c) => c.items.f1 === 1 && c.interfaces.f1 === 1), channels);

    const miss = JSON.parse(JSON.stringify(g2));
    const dropped = miss.items.find((x) => x.name === "ready");
    miss.items = miss.items.filter((x) => x !== dropped && x.name !== "ready");
    miss.items.push({ channel: "웹뷰 메시지", name: "save", from: "file:media/view.js", to: "file:src/host.js", locations: [{ path: "media/view.js", line: 3 }, { path: "media/view.js", line: 5 }], note: "추출기가 놓친 것" });
    const e3 = evalS(sv, miss);
    const fn = e3.falseNegatives.find((x) => x.name === "save");
    const fp = e3.falsePositives.find((x) => x.name === "ready");
    assert("미탐 목록은 정답 위치(여러 곳)와 비고를, 오탐 목록은 구조층 근거 위치를 단다",
      e3.falseNegatives.length === 1 && fn && fn.locations.length === 2 && fn.note === "추출기가 놓친 것" && e3.falsePositives.length === 1 && fp && fp.locations[0].path === "media/view.js" && fp.locations[0].line === 9, JSON.stringify({ fn: e3.falseNegatives, fp: e3.falsePositives }));
    const msgCh = e3.byChannel["웹뷰 메시지"];
    assert("채널별 지표는 그 채널만 깎인다(웹뷰 메시지 2/3 · 다른 채널 1)",
      msgCh.items.matched === 1 && msgCh.items.predicted === 2 && msgCh.items.gold === 2 && msgCh.items.precision === 0.5 && e3.byChannel["VS Code 이벤트"].items.f1 === 1 && e3.byChannel["VS Code 명령"].items.f1 === 1, JSON.stringify(msgCh));

    const flipped = JSON.parse(JSON.stringify(g2));
    const m = flipped.items.find((x) => x.name === "model");
    [m.from, m.to] = [m.to, m.from];
    const e4 = evalS(sv, flipped);
    assert("방향만 틀린 정답 — 아이템(끝 쌍)은 맞고 방향 아이템만 깎인다", e4.items.f1 === 1 && e4.itemsDirected.matched === allItems.length - 1);

    const e5 = evalS(sv, miss, { files: ["src/host.js"] });
    const e6 = evalS(sv, miss, { files: ["src/util.js"] });
    assert("파일 표본으로 좁히면 그 파일에 닿는 관계만 센다(닿는 것이 없으면 분모 0 → null)",
      e5.scope.files.join() === "src/host.js" && e5.items.gold === miss.items.length && e6.items.gold === 0 && e6.items.recall === null && e6.falsePositives.length === 0);

    const withUnsure = { ...JSON.parse(JSON.stringify(miss)), unsure: [{ channel: "웹뷰 메시지", name: "ready", from: "file:media/view.js", to: "file:src/host.js" }, { channel: "웹뷰 메시지", name: "x", from: "?", to: "file:src/host.js" }] };
    const e7 = evalS(sv, withUnsure);
    assert("「모름」 은 정답이 아니다 — 오탐으로 세되 몇 건이 「모름」 에 걸리는지 표시(끝이 ? 여도 형식 통과)", chkG(withUnsure).length === 0 && e7.unsureHits === 1 && e7.falsePositives[0].unsure === true && e7.items.precision === e3.items.precision);

    const bad = { schema: "code-sv-gold-v0.2", items: [
      { channel: "웹뷰 메시지", name: "a", from: "file:x.js", to: "file:x.js" },
      { channel: "웹뷰 메시지", name: "b", from: "x.js", to: "file:y.js" },
      { channel: "웹뷰 메시지", name: "c", from: "file:x.js", to: "file:y.js", locations: [{ path: "x.js", line: 0 }] },
      { channel: "웹뷰 메시지", name: "c", from: "file:x.js", to: "file:y.js" },
    ] };
    const badProblems = chkG(bad);
    assert("v0.2 형식 오류 — 같은 출발·도착 · 끝 형식 · 위치 줄 · 중복을 각각 잡는다", ["출발과 도착이 같다", "from 형식", "locations[0]", "두 번"].every((t) => badProblems.some((p) => p.includes(t))), badProblems.join(" / "));
    const v1 = { schema: "code-sv-gold-v0.1", input: "sample", author: "저자 A", interfaces: sv.interfaces.map((i) => ({ channel: i.channel, ends: i.ends, items: i.items.map((t) => t.name) })) };
    const mix = cmpG(v1, g2);
    assert("v0.1 과 v0.2 정답을 섞어 대조해도 같은 것은 F1 1(방향 아이템은 v0.1 에 방향이 없어 null)", mix.items.f1 === 1 && mix.interfaces.f1 === 1 && mix.itemsDirected === null);

    // 작성 시트 — 후보 만들기
    const svA = JSON.parse(JSON.stringify(sv));
    const svB = JSON.parse(JSON.stringify(sv));
    svA.interfaces = svA.interfaces.filter((i) => i.channel !== "웹뷰 메시지");      // A 는 메시지를 못 봤다
    svA.sidecar.unpairedReceives = [{ type: "ready", path: "src/host.js", line: 20 }];  // …수신만 짝 없음으로
    svA.sidecar.unpairedSends = [{ type: "ghost", path: "media/view.js", line: 30 }];   // A 만의 가짜 송신
    svB.sidecar.unresolvedCommands = [{ command: "other.cmd", path: "src/host.js", line: 40 }];
    const cands = gtool.buildCandidates(svA, svB);
    const row = (name) => cands.find((r) => r.name === name);
    assert("후보 = A·B 아이템 합집합 + 짝 없음(다른 쪽이 짝지은 것은 그 행에 「짝 없음」 으로 표시)",
      cands.length === 6 && row("model").a === "" && row("model").b === "아이템" && row("ready").a === "짝 없음" && row("ready").b === "아이템" && row("workbench.action.closePanel").a === "아이템" && row("workbench.action.closePanel").b === "아이템",
      JSON.stringify(cands.map((r) => [r.id, r.name, r.a, r.b])));
    assert("짝 없는 송신·명령은 도착을 ? 로, 종류를 따로 적는다",
      row("ghost").to === "?" && row("ghost").kind === gtool.KIND.send && row("ghost").a === "짝 없음" && row("other.cmd").to === "?" && row("other.cmd").kind === gtool.KIND.unresolved);
    assert("후보 id 는 R-001 부터 차례 · 같은 입력이면 같은 시트(결정적)",
      cands.map((r) => r.id).join() === "R-001,R-002,R-003,R-004,R-005,R-006" && JSON.stringify(gtool.buildCandidates(svA, svB)) === JSON.stringify(cands));

    const files = new Map(["media/view.js", "src/host.js", "src/util.js"].map((p) => [p, fs.readFileSync(path.join(SAMPLE, p), "utf8")]));
    gtool.annotateRows(cands, files);
    const modelLine = fs.readFileSync(path.join(SAMPLE, "src/host.js"), "utf8").split(/\r?\n/)[11].replace(/\s+/g, " ").trim();
    assert("근거 원문은 근거 줄 그대로(짧게) · 송수신 짝은 도착 파일에서 이름 문자열을 찾아 참고 위치로",
      row("model").text === modelLine.slice(0, 80) && /^media\/view\.js:\d+/.test(row("model").hint), JSON.stringify([row("model").text, row("model").hint]));

    const blind = gtool.sheetCsv(cands, gtool.BLIND_COLUMNS);
    const full = gtool.sheetCsv(cands, gtool.FULL_COLUMNS);
    const blindHeader = gtool.parseCsv(blind)[0];
    assert("눈가림 판에는 A·B 칸이 없고 원본 판에는 있다 · UTF-8 BOM",
      blind.startsWith("﻿") && !blindHeader.includes("A") && !blindHeader.includes("B") && gtool.parseCsv(full)[0].includes("A") && gtool.parseCsv(full)[0].includes("B"));
    const tricky = [["a,b", 'he said "x"', "줄\n바꿈", "=SUM(1)", "-x"]];
    const back = gtool.parseCsv(gtool.toCsv(tricky))[0];
    assert("CSV 왕복 — 쉼표 · 따옴표 · 줄바꿈 · 수식 꼴(앞 공백으로 막고 받을 때 지움)",
      back[0] === "a,b" && back[1] === 'he said "x"' && back[2] === "줄\n바꿈" && back[3] === " =SUM(1)" && back[3].trim() === "=SUM(1)" && back[4].trim() === "-x");
    const euc = gtool.decodeSheet(Buffer.from([0xb0, 0xa1, 0x2c, 0x61]));
    assert("UTF-8 이 아닌 시트는 EUC-KR 로 읽는다(엑셀 기본 CSV 저장)", euc.encoding === "euc-kr" && euc.text === "가,a");

    // 받기(import)
    const filled = gtool.sheetObjects(blind).map((r) => ({ ...r }));
    const set = (name, patch) => Object.assign(filled.find((r) => r.name === name), patch);
    set("model", { judge: "진짜" });
    set("ready", { judge: "O", note: "boot 이 보냄" });
    set("workbench.action.closePanel", { judge: "진짜", tags: "내장명령" });
    set("workspace.onDidChangeTextDocument", { judge: "진짜" });
    set("ghost", { judge: "아님", tags: "시험코드" });
    set("other.cmd", { judge: "진짜" });
    const missingEnd = gtool.importRows(filled, { input: "sample", author: "작성자 1" });
    assert("「진짜」 인데 도착이 ? 이면 멈춘다(맞는 도착을 채우라고 말한다)", missingEnd.errors.some((e) => e.includes("other.cmd") || e.includes("출발·도착을 모른다")), missingEnd.errors.join(" / "));
    set("other.cmd", { fixTo: "selab-store" });
    filled.push({ id: "", channel: "웹뷰 메시지", name: "save", from: "media/view.js", to: "file:src/host.js", locations: "media/view.js:3; media/view.js:5", judge: "", fixFrom: "", fixTo: "", tags: "따로만든객체", note: "직접 읽고 찾음", _line: 99 });
    const imported = gtool.importRows(filled, { input: "sample", author: "작성자 1" });
    const saveItem = imported.gold.items.find((x) => x.name === "save");
    assert("채운 시트 → v0.2 정답(덧붙인 행 · 맞는 도착 · 경로만 쓴 끝 · 아님/모름 분리)",
      imported.errors.length === 0 && imported.gold.items.length === 6 && imported.gold.rejected.length === 1 && saveItem && saveItem.from === "file:media/view.js" && saveItem.locations.length === 2 &&
      imported.gold.items.find((x) => x.name === "other.cmd").to === "external:selab-store" && chkG(imported.gold).length === 0, imported.errors.join(" / "));
    const blankOne = filled.map((r) => (r.name === "model" ? { ...r, judge: "" } : r));
    assert("판정 빈 후보 행이 있으면 멈추고, --partial 이면 알림만 하고 건너뛴다",
      gtool.importRows(blankOne, {}).errors.some((e) => e.includes("판정이 비었다")) && gtool.importRows(blankOne, { partial: true }).errors.length === 0);
    assert("판정 값을 모르면 멈춘다", gtool.importRows(filled.map((r) => (r.name === "model" ? { ...r, judge: "글쎄" } : r)), {}).errors.some((e) => e.includes("글쎄")));
    const e8 = evalS(svB, imported.gold);
    assert("가져온 정답으로 대조 — B 가 주인을 못 찾은 명령 · 사람이 덧붙인 save 가 미탐, 오탐 없음",
      e8.falseNegatives.map((x) => x.name).sort().join() === "other.cmd,save" && e8.falsePositives.length === 0, JSON.stringify(e8.falseNegatives.map((x) => x.name)));

    // 두 작성자 일치도
    const k = gtool.cohenKappa([...Array(20).fill(["진짜", "진짜"]), ...Array(5).fill(["진짜", "아님"]), ...Array(10).fill(["아님", "진짜"]), ...Array(15).fill(["아님", "아님"])], ["진짜", "아님", "모름"]);
    assert("Cohen's kappa — 교과서 예(관찰 0.7 · 기대 0.5 → 0.4)", k.observed === 0.7 && k.expected === 0.5 && k.kappa === 0.4, JSON.stringify(k));
    const other = filled.map((r) => ({ ...r }));
    Object.assign(other.find((r) => r.name === "ghost"), { judge: "모름" });
    Object.assign(other.find((r) => r.name === "other.cmd"), { fixTo: "selab-collab" });
    const second = other.filter((r) => r.name !== "save");
    const ag = gtool.agreeRows(filled, second, { authors: ["작성자 1", "작성자 2"] });
    const reasons = ag.disagreements.map((d) => `${d.name}:${d.reason}`).sort();
    assert("일치도 — 판정이 다른 행 · 출발·도착이 다른 행 · 한쪽만 덧붙인 행이 불일치 목록에 든다",
      ag.disagreements.length === 3 && reasons.some((x) => x.startsWith("ghost:판정")) && reasons.some((x) => x.startsWith("other.cmd:출발")) && reasons.some((x) => x.startsWith("save:작성자 1 만")), reasons.join(" / "));
    assert("일치도 — kappa · 「진짜」 집합 F1 을 낸다(같지 않으니 1 미만)", ag.kappa.n === 6 && ag.kappa.kappa < 1 && ag.trueSetAgreement.items.f1 < 1 && ag.trueSetAgreement.items.f1 > 0);
    const consRows = gtool.sheetObjects(gtool.consensusCsv(ag));
    const blanks = consRows.filter((r) => !r.judge).map((r) => r.name).sort();
    assert("합의시트 — 일치한 판정은 채우고 갈린 것만 비운다", blanks.join() === "ghost,other.cmd,save", blanks.join());
    for (const r of consRows) if (!r.judge) Object.assign(r, r.name === "ghost" ? { judge: "아님" } : r.name === "other.cmd" ? { judge: "진짜", fixTo: "external:selab-store" } : { judge: "진짜" });
    const consensusGold = gtool.importRows(consRows, { input: "sample", author: "합의" });
    assert("회의에서 채운 합의시트를 받으면 합의 정답이 된다", consensusGold.errors.length === 0 && cmpG(consensusGold.gold, imported.gold).items.f1 === 1, consensusGold.errors.join(" / "));

    const sample = gtool.pickSample(["dev-harness/x.js", "src/a.js", "src/b.js", "src/c.js", "media/d.js", "src/e.selfcheck.mjs"],
      new Map(["dev-harness/x.js", "src/a.js", "src/b.js", "src/c.js", "media/d.js", "src/e.selfcheck.mjs"].map((p) => [p, "x\n".repeat(50)])),
      [{ from: "file:src/a.js", to: "?", locations: [{ path: "src/a.js", line: 1 }] }], { with: 1, without: 2 });
    assert("파일 표본 — 시험 코드 제외 · 후보가 닿는 파일 1 + 안 닿는 파일 2 · 같은 씨앗이면 같은 표본",
      sample.length === 3 && sample.some((f) => f.path === "src/a.js") && !sample.some((f) => /dev-harness|selfcheck/.test(f.path)), JSON.stringify(sample));
  }

  console.log("\n\x1b[1m[18] 수집 제외 기록 · 넓힌 구조 불변 키(2026-11-16)\x1b[0m");
  {
    const exDir = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-ex-"));
    try {
      const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(exDir, rel)), { recursive: true }); fs.writeFileSync(path.join(exDir, rel), text); };
      put("src/a.js", "const x = 1;\n");
      put("src/a.test.js", "test();\n");
      put("src/b.d.ts", "export {};\n");
      put("tests/t1.js", "1;\n");
      put("tests/deep/t2.ts", "2;\n");
      put("docs/readme.md", "# 소스 아님\n");
      put("node_modules/lib/index.js", "1;\n");
      put(".hidden/h.js", "1;\n");
      const st = buildStructure(exDir, OPTIONS);
      const ce = st.sidecar.collectExcluded;
      const dirs = Object.fromEntries(ce.dirs.map((d) => [d.path, d.sourceFiles]));
      assert("수집 제외 — 사유별 파일 수(test · typeDeclaration)와 뺀 폴더 안 소스 수(tests 2), node_modules 는 안 셈(null), 소스 0 인 폴더(docs)는 안 적음",
        st.blocks.length === 1 && ce.files.test === 1 && ce.files.typeDeclaration === 1 && dirs.tests === 2 && dirs.node_modules === null && dirs[".hidden"] === 1 && !("docs" in dirs) && ce.total === 5,
        JSON.stringify(ce));
    } finally {
      fs.rmSync(exDir, { recursive: true, force: true });
    }

    const { structuralKey: fileKey } = require("../lib/enrich");
    const { structuralKey: relKey } = require("../lib/relationEnrich");
    const copy = (o) => JSON.parse(JSON.stringify(o));
    const s1 = copy(s);
    const k0 = fileKey(s1);
    const s2 = copy(s1); s2.blocks[0].summary = "설명"; s2.interfaces[0].items[0].display = "표시 이름";
    const s3 = copy(s1); s3.interfaces[0].items[0].evidence[0].line += 1;
    assert("파일 단위 구조 키 — 설명·표시 이름은 바꿀 수 있고, 근거 줄을 바꾸면 키가 바뀐다", fileKey(s2) === k0 && fileKey(s3) !== k0);
    const sub = { blocks: [{ id: "B1", path: "a" }], dependencies: [{ from: "a", to: "b", relation: { width: 3, band: 1, red: false, label: "가져다 씀 (3)" } }], interfaces: [] };
    const r0 = relKey(sub);
    const r1 = copy(sub); r1.dependencies[0].relation.label = "목적 (3)"; r1.dependencies[0].relation.review = true;
    const r2 = copy(sub); r2.dependencies[0].relation.red = true;
    const r3 = copy(sub); r3.dependencies[0].relation.band = 2;
    assert("관계도 구조 키 — 라벨·검토 표시만 바꿀 수 있고, 빨강·굵기 구간을 바꾸면 키가 바뀐다", relKey(r1) === r0 && relKey(r2) !== r0 && relKey(r3) !== r0);
  }

  console.log("\n\x1b[1m[19] 같은 파일 데이터 흐름 — 변수·반환값·조건식으로 송신 타입 찾기(2026-11-16)\x1b[0m");
  {
    const B = (src, opts = {}) => require("../lib/extractTs").extractFacts(src, { file: "w.js", ...opts });
    const src = [
      "const K = 'from-const';",
      "function buildDelete(cell) { if (!cell) return null; return { type: 'delete-connection', id: cell.id }; }",
      "const make = (x) => ({ type: 'arrow-made', x });",
      "function onClick(edge) {",
      "  const msg = { type: 'node-geometry', nodes: [] };",
      "  vscode.postMessage(msg);",
      "  vscode.postMessage(buildDelete(edge));",
      "  ns.Editor.post(make(1));",
      "  post(edge ? { type: 'a' } : { type: 'b' });",
      "  post({ type: K });",
      "  post(unknownFromOtherFile());",
      "}",
    ].join("\n");
    const v = B(src).sends.map((x) => x.value).sort().join(",");
    assert("송신 인자를 같은 파일 안에서 따라간다 — 변수 · 함수 반환값(화살표 포함) · 조건식 · 상수 type, 다른 파일 함수는 따라가지 않는다",
      v === "a,arrow-made,b,delete-connection,from-const,node-geometry", v);
    const v0 = B(src, { rules: false }).sends.map((x) => x.value).sort().join(",");
    assert("절제 변형 B0 는 데이터 흐름을 따라가지 않는다(규칙) — 객체 리터럴 인자만", v0 === "", v0);
  }

  console.log("\n\x1b[1m[20] 규칙 공백 보강 — 내장 명령 · 뷰 자동 명령 · host/webview 폴더(2026-11-16)\x1b[0m");
  {
    const rd = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-rules-"));
    try {
      const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(rd, rel)), { recursive: true }); fs.writeFileSync(path.join(rd, rel), text); };
      put("package.json", JSON.stringify({ name: "app", contributes: { views: { explorer: [{ id: "appPeers" }] } } }));
      put("src/extension.js", [
        "const vscode = require('vscode');",
        "vscode.commands.executeCommand('revealFileInOS', uri);",
        "vscode.commands.executeCommand('markdown.showPreview', uri);",
        "vscode.commands.executeCommand('appPeers.focus');",
      ].join("\n"));
      put("guide/host/addon.js", "function attach(postMessage) { postMessage({ type: 'progress' }); }\nfunction handleMessage(message) { if (message.type === 'act') {} }\n");
      put("guide/webview/ui.js", "window.addEventListener('message', (e) => { if (e.data.type === 'progress') {} });\nvscode.postMessage({ type: 'act' });\n");
      for (const ex of ["regex", "tree-sitter"]) {
        const st = buildStructure(rd, { repoRoot: null, scanWorkspace: false, extractor: ex });
        const hostItems = st.interfaces.filter((i) => i.ends.includes("external:VS Code 호스트")).flatMap((i) => i.items.map((x) => x.name)).sort();
        const internal = st.sidecar.internalCommands.map((c) => `${c.command}→${c.to}`);
        assert(`[${ex}] 내장 명령(revealFileInOS·markdown.showPreview)은 VS Code 호스트로, 뷰 자동 명령(appPeers.focus)은 폴더 안 명령(package.json)으로`,
          hostItems.includes("revealFileInOS") && hostItems.includes("markdown.showPreview") && internal.includes("appPeers.focus→package.json") && st.sidecar.unresolvedCommands.length === 0,
          JSON.stringify({ hostItems, internal, unresolved: st.sidecar.unresolvedCommands }));
        if (ex === "tree-sitter") {
          const msg = st.interfaces.filter((i) => i.channel === "웹뷰 메시지").flatMap((i) => i.items.map((x) => `${x.name}:${x.from.slice(5)}→${x.to.slice(5)}`)).sort();
          assert("같은 최상위 폴더 안 host/ ↔ webview/ 는 다른 쪽으로 보고 짝짓는다(guide/host ↔ guide/webview)",
            JSON.stringify(msg) === JSON.stringify(["act:guide/webview/ui.js→guide/host/addon.js", "progress:guide/host/addon.js→guide/webview/ui.js"]), JSON.stringify(msg));
        }
      }
    } finally {
      fs.rmSync(rd, { recursive: true, force: true });
    }
  }

  console.log("\n\x1b[1m[21] 다른 파일 상수로 등록한 명령 · Object.assign 송신(2026-11-16)\x1b[0m");
  {
    const B = (src, opts = {}) => require("../lib/extractTs").extractFacts(src, { file: "w.ts", ...opts });
    const sends = B("post(Object.assign({ type: 'progress-request', id }, extra));\nns.post?.(Object.assign({}, sel, { type: 'open-panel' }));").sends.map((x) => x.value).sort().join(",");
    assert("Object.assign 인자 가운데 객체 리터럴의 type 을 송신으로 본다", sends === "open-panel,progress-request", sends);

    const rd = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-xfile-"));
    try {
      const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(rd, rel)), { recursive: true }); fs.writeFileSync(path.join(rd, rel), text); };
      put("package.json", JSON.stringify({ name: "app" }));
      put("src/ids.ts", "export const LINK_COMMANDS = { getState: 'app.link.getState', confirm: 'app.link.confirm' } as const;\nexport const SOLO = 'app.link.solo';\n");
      put("src/host.ts", [
        "import * as vscode from 'vscode';",
        "import { LINK_COMMANDS, SOLO as ONE } from './ids.js';",
        "function registerOnce(context: any, commands: any, command: string, cb: any) { context.subscriptions.push(commands.registerCommand(command, cb)); }",
        "export function activate(context: any) {",
        "  registerOnce(context, vscode.commands, LINK_COMMANDS.getState, () => 1);",
        "  registerOnce(context, vscode.commands, 'app.link.inline', () => 2);",
        "  vscode.commands.registerCommand(ONE, () => 3);",
        "}",
      ].join("\n"));
      put("src/use.ts", "import * as vscode from 'vscode';\nvscode.commands.executeCommand('app.link.getState');\nvscode.commands.executeCommand('app.link.inline');\nvscode.commands.executeCommand('app.link.solo');\n");
      const facts = B(fs.readFileSync(path.join(rd, "src/host.ts"), "utf8"));
      assert("래퍼 등록의 문자열 인자는 바로 등록으로, 가져온 상수는 참조(commandRefs)로 낸다",
        facts.commandsRegistered.map((c) => c.value).join(",") === "app.link.inline" && JSON.stringify(facts.commandRefs.map((r) => r.name).sort()) === JSON.stringify(["LINK_COMMANDS.getState", "SOLO"]),
        JSON.stringify({ reg: facts.commandsRegistered, refs: facts.commandRefs }));
      const ids = B(fs.readFileSync(path.join(rd, "src/ids.ts"), "utf8")).exportedCommandIds.map((x) => `${x.name}=${x.value}`).sort();
      assert("내보낸 명령 ID 상수 — 객체 속성(as const)과 문자열", JSON.stringify(ids) === JSON.stringify(["LINK_COMMANDS.confirm=app.link.confirm", "LINK_COMMANDS.getState=app.link.getState", "SOLO=app.link.solo"]), JSON.stringify(ids));
      for (const ex of ["tree-sitter", "regex"]) {
        const st = buildStructure(rd, { repoRoot: null, scanWorkspace: false, extractor: ex });
        const internal = st.sidecar.internalCommands.map((c) => `${c.command}→${c.to}`).sort();
        const unresolved = st.sidecar.unresolvedCommands.map((c) => c.command).sort();
        if (ex === "tree-sitter") {
          assert("[tree-sitter] 다른 파일 상수로 등록한 명령을 한 단계 따라가 폴더 안 명령으로 푼다(미해결 0)",
            JSON.stringify(internal) === JSON.stringify(["app.link.getState→src/host.ts", "app.link.inline→src/host.ts", "app.link.solo→src/host.ts"]) && unresolved.length === 0,
            JSON.stringify({ internal, unresolved }));
        } else {
          assert("[regex] 기준선은 이 규칙이 없다 — 래퍼·가져온 상수 등록은 그대로 미해결이거나 상수 후보로만 남는다", !internal.includes("app.link.getState→src/host.ts"), JSON.stringify({ internal, unresolved }));
        }
      }
      const b0 = B(fs.readFileSync(path.join(rd, "src/host.ts"), "utf8"), { rules: false });
      assert("절제 변형 B0 는 래퍼·가져온 상수 등록을 풀지 않는다(규칙)", !b0.commandRefs && !b0.commandsRegistered.some((c) => c.value === "app.link.inline"), JSON.stringify(b0.commandsRegistered));
    } finally {
      fs.rmSync(rd, { recursive: true, force: true });
    }
  }

  console.log("\n\x1b[1m[22] 공개 예제 외부 검증에서 나온 규칙 — command 키 · 송신 래퍼 · await 형 인자 · 웹뷰 주인(2026-11-16)\x1b[0m");
  {
    const B = (src, opts = {}) => require("../lib/extractTs").extractFacts(src, { file: "w.ts", ...opts });
    const v = (f, k) => f[k].map((x) => x.value).sort().join(",");
    const cmdKey = B("vscode.postMessage({ command: 'alert', text: 'x' });\nwindow.addEventListener('message', (event) => { const message = event.data; switch (message.command) { case 'refactor': break; } });");
    assert("메시지 구분 키 command — { command: 'x' } 송신 · switch (message.command) 수신", v(cmdKey, "sends") === "alert" && v(cmdKey, "receives") === "refactor", JSON.stringify({ s: cmdKey.sends, r: cmdKey.receives }));
    const cmdKey0 = B("vscode.postMessage({ command: 'alert' });", { rules: false });
    assert("절제 변형 B0 는 type 키만 본다", cmdKey0.sends.length === 0, JSON.stringify(cmdKey0.sends));
    const wrap = B([
      "class Ed {",
      "  async open(panel) { await this.postMessageWithResponse<number[]>(panel, 'getFileData', {}); this.postMessage(panel, 'init', {}); this.postMessage(panel, someVar, {}); }",
      "  private postMessageWithResponse<R>(panel, type: string, body: any) { panel.webview.postMessage({ type, requestId: 1, body }); }",
      "  private postMessage(panel, type: string, body: any) { panel.webview.postMessage({ type, body }); }",
      "}",
      "client.sendRequest('imm/historyPreview', { direction: 'redo' });",
    ].join("\n"));
    assert("송신 래퍼 — 매개변수가 type 칸이 되는 같은 파일 함수의 호출(await·형 인자 포함)만 송신, sendRequest('문자열') 는 아니다", v(wrap, "sends") === "getFileData,init", JSON.stringify(wrap.sends));
    const aw = B("async function f() { const x = await vscode.commands.executeCommand<string>('a.b.c'); }");
    assert("await 와 형 인자가 붙은 호출(TS 문법은 함수 칸을 await 식으로 읽는다)도 이름을 본다", v(aw, "commandsExecuted") === "a.b.c", JSON.stringify(aw.commandsExecuted));

    const rd = fs.mkdtempSync(path.join(os.tmpdir(), "code2block-owner-"));
    try {
      const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(rd, rel)), { recursive: true }); fs.writeFileSync(path.join(rd, rel), text); };
      put("package.json", JSON.stringify({ name: "app" }));
      put("src/extension.ts", "import * as vscode from 'vscode';\nimport { CatEditor } from './catEditor';\nimport { PawEditor } from './pawEditor';\n");
      put("src/catEditor.ts", "import * as vscode from 'vscode';\nexport class CatEditor { html(u) { return vscode.Uri.joinPath(u, 'media', 'cat.js'); } go(p) { p.webview.postMessage({ type: 'update' }); p.webview.onDidReceiveMessage((e) => { switch (e.type) { case 'add': break; } }); } }\n");
      put("src/pawEditor.ts", "import * as vscode from 'vscode';\nexport class PawEditor { html(u) { return [vscode.Uri.joinPath(u, 'media', 'paw.js'), vscode.Uri.joinPath(u, 'media', 'pawTools.js')]; } go(p) { p.webview.postMessage({ type: 'update' }); p.webview.onDidReceiveMessage((e) => { if (e.type === 'add') {} }); } }\n");
      put("media/cat.js", "window.addEventListener('message', (event) => { const message = event.data; switch (message.type) { case 'update': break; } });\nvscode.postMessage({ type: 'add' });\n");
      put("media/paw.js", "window.addEventListener('message', (event) => { const message = event.data; if (message.type === 'update') {} });\n");
      put("media/pawTools.js", "vscode.postMessage({ type: 'add' });\n");
      const st = buildStructure(rd, { repoRoot: null, scanWorkspace: false, extractor: "tree-sitter" });
      const msg = st.interfaces.filter((i) => i.channel === "웹뷰 메시지").flatMap((i) => i.items.map((x) => `${x.name}:${x.from.slice(5)}→${x.to.slice(5)}`)).sort();
      assert("웹뷰 주인 — 같은 이름(update·add)을 두 편집기가 쓰면 파일 이름을 적은 호스트와 그 웹뷰끼리만 긋는다(한 파일이 함께 적은 스크립트는 한 페이지)",
        JSON.stringify(msg) === JSON.stringify(["add:media/cat.js→src/catEditor.ts", "add:media/pawTools.js→src/pawEditor.ts", "update:src/catEditor.ts→media/cat.js", "update:src/pawEditor.ts→media/paw.js"]),
        JSON.stringify(msg));
      assert("웹뷰 주인 — 뺀 이름 짝은 사이드카 ownershipSkipped 에 남는다", (st.sidecar.ownershipSkipped || []).length === 4, JSON.stringify(st.sidecar.ownershipSkipped));
    } finally {
      fs.rmSync(rd, { recursive: true, force: true });
    }
  }

  // TypeScript ESM 의 `./a.js` import 는 a.ts 를 가리킨다 — 못 풀면 TS 패키지의 폴더 안 import 가 모두 못 푼 것으로 남는다
  {
    const { resolveImport } = require("../lib/coarsen");
    const files = new Set(["src/a.ts", "src/b.js", "src/b.ts", "src/v.tsx", "src/m.mts"]);
    assert("resolveImport — TS 의 ./a.js 는 a.ts 로 푼다", resolveImport("src/x.ts", "./a.js", files) === "src/a.ts");
    assert("resolveImport — 같은 이름 .js 가 있으면 .js 가 먼저다", resolveImport("src/x.ts", "./b.js", files) === "src/b.js");
    assert("resolveImport — .js → .tsx · .mjs → .mts 도 푼다", resolveImport("src/x.ts", "./v.js", files) === "src/v.tsx" && resolveImport("src/x.ts", "./m.mjs", files) === "src/m.mts");
    assert("resolveImport — 없는 파일은 그대로 못 푼다(null)", resolveImport("src/x.ts", "./none.js", files) === null);
  }

  console.log("\n\x1b[1m[23] RQ3 LLM 기준선 — 블록 나누기 · 입력 묶기 · 응답 꺼내기(LLM 은 부르지 않는다)\x1b[0m");
  {
    const bl = require("../scripts/code2block-llm-baseline");
    const files = ["a.js", "src/b.js", "src/c.js", "src/ui/d.js"];
    const fb = bl.blocksOf(files, "folder").map((b) => `${b.name}:${b.files.length}`);
    assert("폴더 단위 블록은 경로만으로 정한다(소스가 든 폴더마다 하나, 바로 아래는 (root))", JSON.stringify(fb) === JSON.stringify(["(root):1", "src:2", "src/ui:1"]), JSON.stringify(fb));
    assert("파일 단위 블록은 파일마다 하나", bl.blocksOf(files, "file").length === 4);
    const texts = new Map([["small.js", "x\n".repeat(10)], ["big.js", "y\n".repeat(3000)]]);
    const ch = bl.chunksOf(["small.js", "big.js"], texts, 1000);
    const bigParts = ch.filter((c) => c[0].file === "big.js");
    assert("묶음 한도를 넘는 파일은 줄 범위로 쪼개고 줄 번호는 원래 파일 기준이다", ch[0][0].file === "small.js" && bigParts.length > 1 && bigParts[1][0].from > 1 && /lines \d+-\d+ of 3001/.test(bl.chunkText(bigParts[1], texts)), JSON.stringify(ch.map((c) => c.map((x) => `${x.file}${x.from ? `@${x.from}` : ""}`))));
    assert("응답에서 ```sysml 블록만 꺼낸다", bl.fenced("설명\n```sysml\npackage 'x' { }\n```\n끝", "sysml").trim() === "package 'x' { }" && bl.fenced("없음", "sysml") === null);
    assert("기준선 프롬프트는 RQ2 정답과 같은 관계 정의(시험 코드 제외 · 같은 쪽 제외 · 같은 패키지 명령 제외)를 담는다", /dev-harness/.test(bl.SYSTEM_SINGLE) && /Same-side pairs/.test(bl.SYSTEM_SINGLE) && /same package are NOT relations/.test(bl.SYSTEM_ASSEMBLE));
  }

  console.log("\n\x1b[1m[24] 통신 방식 묶음(프로파일) — 핵심은 중립, VS Code 확장 값은 묶음에서(2026-11-17, 계획서 §4.0 P6)\x1b[0m");
  {
    const profiles = require("../lib/profiles");
    const vs = profiles.active();
    assert("기본 묶음은 vscode-extension 이고 채널 · 호스트 블록 · 추출 규칙 · 이름 관례를 갖는다",
      vs.name === "vscode-extension" && vs.channels.message === "웹뷰 메시지" && vs.hostBlock === "VS Code 호스트" && vs.extract.commandRegister.has("registerCommand") && vs.conventions.messageParam.test("raw"), vs.name);
    let threw = false;
    try { profiles.get("없는-묶음"); } catch (e) { threw = /알 수 없는 통신 방식 묶음/.test(e.message); }
    assert("없는 묶음을 고르면 조용히 기본으로 넘어가지 않고 멈춘다", threw);
    const st = require("../lib/structure");
    assert("구조층이 내보내는 호스트 블록 · 채널 이름은 묶음 값 그대로다", st.HOST_BLOCK === vs.hostBlock && st.CHANNEL === vs.channels);
    const src = ["extractTs.js", "structure.js"].map((f) => fs.readFileSync(path.join(__dirname, "..", "lib", f), "utf8")).join("\n").split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*)/.test(l)).join("\n");
    const leaked = ['"vscode"', '"registerCommand"', '"executeCommand"', "acquireVsCodeApi", '"VS Code 호스트"', '"createFileSystemWatcher"'].filter((t) => src.includes(t));
    assert("핵심 코드(extractTs · structure)에 VS Code 확장 전용 글자가 남지 않는다(주석 제외)", leaked.length === 0, JSON.stringify(leaked));
  }

  // ── 출력 언어(--lang, 2026-11-20) — 실행기를 따로 띄워 본다(언어는 모듈을 불러올 때 정해지는 상수에도 닿는다) ──
  console.log("\n\x1b[1m[출력 언어] --lang en\x1b[0m");
  {
    const { spawnSync } = require("child_process");
    const runner = path.join(__dirname, "..", "scripts", "code2block.js");
    const langRoot = fs.mkdtempSync(path.join(os.tmpdir(), "c2b-lang-"));
    const run = (name, extra) => {
      const out = path.join(langRoot, name);
      const r = spawnSync(process.execPath, [runner, SAMPLE, "--extractor", "regex", "--out", out, ...extra], { encoding: "utf8" });
      const read = (dir, ext) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n") : "");
      return { status: r.status, stderr: r.stderr, text: read(out, ".sysml") + read(path.join(out, "view"), ".selab") };
    };
    const ko = run("ko", ["--subsystem"]);
    const en = run("en", ["--subsystem", "--lang", "en"]);
    const koFile = run("ko-file", []);
    const enFile = run("en-file", ["--lang", "en"]);
    assert("기본(옵션 없음)은 한국어 그대로다 — 머리말 줄 「이해 뷰」 · 외부 블록 「VS Code 호스트」", ko.status === 0 && ko.text.includes("이해 뷰") && koFile.text.includes("VS Code 호스트"));
    assert("--lang en 산출물(.sysml · .selab)에는 한글이 없다", en.status === 0 && en.text.length > 0 && !/[가-힣]/.test(en.text), (en.text.match(/[가-힣]+/g) || []).slice(0, 5).join(","));
    assert("--lang en 관계도 칸에 lang: \"en\" 이 실리고, 기본(한국어)에는 칸이 없다", /"lang":\s*"en"/.test(en.text) && !/"lang":/.test(ko.text));
    assert("--lang en 머리말 줄과 외부 블록 이름이 영어다", en.text.includes("Comprehension view") && enFile.status === 0 && enFile.text.includes("VS Code Host") && !/[가-힣]/.test(enFile.text));
    const bad = run("bad", ["--subsystem", "--lang", "fr"]);
    assert("없는 언어는 조용히 한국어로 넘어가지 않고 멈춘다", bad.status !== 0 && /알 수 없는 출력 언어/.test(bad.stderr));
    fs.rmSync(langRoot, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
