"use strict";

/*----------------------------------------------------------------------------+-
[code2block/profiles/vscode-extension] 통신 방식 묶음(프로파일) — VS Code 확장
-+----------------------------------------------------------------------------+-
- 왜(2026-11-17, 계획서 §4.0 P6·P7 · 결정 D16): 목표는 범용 코드 → 블록(C2B)이다. 핵심(사실 추출 틀 · 구조층 · 렌더 ·
  검증)은 「보내기 사실 · 받기 사실 · 짝 키 · 어느 쪽인가」만 알고, 무엇이 보내기·받기인지는 통신 방식 묶음이 정한다.
  이 파일이 첫 묶음 — VS Code 확장의 세 채널(웹뷰 메시지 · VS Code 명령 · VS Code 이벤트)이다.
  예전에는 이 값들이 lib/extractTs.js · lib/structure.js 안에 박혀 있었다. 옮기면서 값과 동작은 하나도 바꾸지 않았다
  (전후 출력 대조, 연구 폴더 profile-refactor-20261117).
- 다른 통신(HTTP 경로 · 메시지 큐 · 화면 이벤트 · Electron IPC)은 이 꼴의 묶음을 더해 지원한다 — 핵심 코드를 고치지 않는다.
- 칸
  * 구조층(structure.js): channels · hostBlock · hostImports · sideFolders · isHostCommand · commandWords ·
    manifestCommands · viewCommandsOf · serverCommands
  * 추출기(extractTs.js, extract.*): 송신 함수 · 처리기 등록 · 메시지 키 · 명령 등록/호출 · 호스트 이벤트 · 심은 스크립트 표지
  * conventions.* — 특정 저장소 실측으로 넣은 이름 관례 규칙(P7). 기본으로 켜져 있지만 범용 기본값은 아니다 —
    다른 저장소에서 검증되기 전에는 묶음의 선택 규칙으로 본다.
-+----------------------------------------------------------------------------*/

const { L } = require("../lang");
const fs = require("fs");
const path = require("path");

const readText = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

// ── 구조층 ──
const HOST_COMMAND = /^(workbench|vscode|editor|setContext|cursor|list|explorer|search|git)\b/;
// 접두어로 못 가르는 VS Code 내장 명령(내장 확장 포함) — 「VS Code 호스트」로 보낸다(2026-11-16 규칙 공백 보강).
const BUILTIN_COMMANDS = new Set([
  "revealFileInOS", "revealInExplorer", "copyFilePath", "copyRelativeFilePath", "openInTerminal",
  "markdown.showPreview", "markdown.showPreviewToSide", "markdown.showLockedPreviewToSide", "markdown.showSource", "markdown.preview.refresh",
  "notifications.clearAll", "notifications.focusToasts", "notebook.execute", "references-view.findReferences",
]);
// VS Code 가 기여한 뷰마다 자동으로 만드는 명령 — <뷰 id>.focus 등. 주인은 그 뷰를 package.json 에 선언한 패키지다.
const VIEW_COMMAND_SUFFIXES = ["focus", "resetViewLocation", "toggleVisibility", "removeView"];

function manifestViewIds(dir) {
  let pkg;
  try {
    pkg = JSON.parse(readText(path.join(dir, "package.json")) || "{}");
  } catch {
    return [];
  }
  const out = [];
  for (const list of Object.values((pkg.contributes && pkg.contributes.views) || {})) {
    for (const v of Array.isArray(list) ? list : []) if (v && typeof v.id === "string") out.push(v.id);
  }
  return out;
}

// package.json 이 선언한 명령(contributes.commands · activationEvents onCommand:)을 리턴한다.
function manifestCommands(dir) {
  let pkg;
  try {
    pkg = JSON.parse(readText(path.join(dir, "package.json")) || "{}");
  } catch {
    return [];
  }
  const out = [];
  for (const c of (pkg.contributes && pkg.contributes.commands) || []) if (c && typeof c.command === "string") out.push(c.command);
  for (const e of pkg.activationEvents || []) if (typeof e === "string" && e.startsWith("onCommand:")) out.push(e.slice(10));
  return out;
}

// 러스트 언어 서버가 workspace/executeCommand 로 받는 명령(ExecuteCommandOptions { commands: vec![…] })을 리턴한다.
// VS Code 는 언어 클라이언트를 통해 이 명령을 서버로 넘기므로 registerCommand 로는 안 보인다(selab.ast.applyChanges 등).
// 확장 package.json 이 하위 폴더에 있는 패키지(selab-rust-lsp/vscode-ext)도 있어 바로 위 폴더의 crates/ 까지 본다.
function serverCommands(dir) {
  const out = [];
  const crates = [path.join(dir, "crates"), path.join(dir, "..", "crates")].find((p) => fs.existsSync(p));
  if (!crates) return out;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === "target" || e.name.startsWith(".")) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".rs")) {
        const text = readText(p);
        for (const m of text.matchAll(/ExecuteCommandOptions\s*\{[^}]*?commands\s*:\s*vec!\s*\[([\s\S]*?)\]/g)) {
          for (const s of m[1].matchAll(/"([^"]+)"/g)) out.push(s[1]);
        }
      }
    }
  };
  walk(crates);
  return out;
}

module.exports = {
  name: "vscode-extension",
  label: "VS Code 확장(웹뷰 메시지 · VS Code 명령 · VS Code 이벤트)",

  // 구조층
  channels: { message: "웹뷰 메시지", command: "VS Code 명령", event: "VS Code 이벤트" },
  hostBlock: L("VS Code 호스트", "VS Code Host"),
  hostImports: new Set(["vscode"]), // 이 모듈을 import 하는 파일이 든 최상위 폴더 = 확장(호스트) 쪽
  sideFolders: { webview: ["webview", "webviews"], host: ["host"] }, // 경로 안 폴더 이름이 쪽을 말하면 앞선다
  isHostCommand: (id) => HOST_COMMAND.test(id) || BUILTIN_COMMANDS.has(id),
  commandWords: /registerCommand|registerTextEditorCommand|executeCommand/, // 다른 패키지 훑기 때 파싱할 파일 거르기
  manifestCommands,
  viewCommandsOf: (dir) => manifestViewIds(dir).flatMap((id) => VIEW_COMMAND_SUFFIXES.map((x) => `${id}.${x}`)),
  serverCommands,

  // 추출기(tree-sitter)
  extract: {
    sendCallee: /^[\w$]*(?:post|Post|send|Send)[\w$]*$/,
    handlerRegister: new Set(["onDidReceiveMessage", "onMessage", "onmessage", "addMessageListener"]),
    domMessageEvent: "message", // addEventListener('message', …) · `.onmessage =`
    domMessageProperty: "onmessage",
    messageEnvelope: new Set(["data", "message"]), // 메시지 값을 담은 속성(e.data · x.message)
    // 메시지 종류를 담는 키 — type 이 이 저장소들의 관례, command 는 VS Code 공식 웹뷰 예제의 관례(2026-11-16 외부 검증). B0·A 는 type 만
    messageKeys: new Set(["type", "command"]),
    commandRegister: new Set(["registerCommand", "registerTextEditorCommand"]),
    commandExecute: "executeCommand",
    apiRoot: "vscode", // vscode.<이름 공간>.on…
    hostNamespaces: new Set(["workspace", "window", "languages", "debug", "tasks", "extensions", "commands"]),
    hostEvent: /^on(?:Did|Will)[A-Za-z]+$/,
    fileWatcher: { call: "createFileSystemWatcher", event: "workspace.createFileSystemWatcher" },
    embedMark: /<script\b|acquireVsCodeApi/, // 문자열에 심은 웹뷰 스크립트 표지
  },

  // 이름 관례 규칙(P7 — 특정 저장소 실측. 범용 기본값이 아니다)
  conventions: {
    handlerName: /^(?:handle|on|process|dispatch|route|receive|parse|validate|normalize)\w*Message/i,
    // 메시지를 받는 매개변수 이름 — 이 저장소들의 관례(handleMutation(message) · handleMessage(raw) · dispatch(message)). 2026-11-16 실측
    messageParam: /^(?:message|msg|rawMessage|raw|incoming|incomingMessage|webviewMessage)$/,
    // 보내는 함수 — 매개변수가 message 여도 받은 메시지가 아니다(post(message) · request(message) · watchNavigationRequest(message), 2026-11-16 실측)
    outgoingFn: /^(?:post|send|request|emit|watch|notify|forward)/i,
    // 메시지 값을 받아 메시지(또는 그것을 담은 결과)를 돌려주는 함수 — parseWebviewMessage(raw) · normalize(message)
    messageTransform: /^(?:parse|normalize|validate|sanitize|decode|coerce)/i,
  },
};
