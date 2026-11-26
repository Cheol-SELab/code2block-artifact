"use strict";

/*----------------------------------------------------------------------------+-
[code2block/extractJs] JS/TS 파일 한 개의 사실 — 구조층 1단계
-+----------------------------------------------------------------------------+-
- 기능
  * import 지정자 · 웹뷰 메시지 송신/수신 타입 · VS Code 명령 등록/호출 ·
    VS Code 호스트 이벤트 구독 · 전역 이름 공간 정의/사용 경로 · 머리 설명 주석을 줄 번호와 함께 뽑는다.
- 원칙
  * 주석 속 코드가 사실로 잡히지 않게 주석을 같은 길이의 공백으로 지운 본문에서 찾는다(줄 번호 보존).
  * 정규식만 쓴다 — 같은 본문이면 같은 결과다. 판단이 필요한 것은 2단계(AI)로 넘긴다.
-+----------------------------------------------------------------------------*/

// 주석을 같은 길이의 공백으로 바꾼 본문을 리턴한다. 문자열·템플릿 리터럴 안은 건드리지 않는다.
function stripComments(src) {
  const out = src.split("");
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") out[i++] = " ";
    } else if (c === "/" && d === "*") {
      out[i++] = " ";
      out[i++] = " ";
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] !== "\n") out[i] = " ";
        i++;
      }
      if (i < n) {
        out[i++] = " ";
        out[i++] = " ";
      }
    } else if (c === "'" || c === "\"" || c === "`") {
      i++;
      while (i < n && src[i] !== c) {
        if (src[i] === "\\") i++;
        if (c !== "`" && src[i] === "\n") break; // 닫히지 않은 문자열 방어
        i++;
      }
      i++;
    } else {
      i++;
    }
  }
  return out.join("");
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

// 문자 위치를 1부터 세는 줄 번호로 바꾼다(이진 탐색).
function lineOf(starts, index) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const Q = "(['\"`])";
const NAME = "([\\w@$:./-]+)";

const RE_IMPORT_FROM = new RegExp(`^\\s*(?:import|export)\\b[^'"\`;]*?\\bfrom\\s*${Q}([^'"\`]+)\\1`, "gm");
const RE_IMPORT_BARE = new RegExp(`^\\s*import\\s*${Q}([^'"\`]+)\\1`, "gm");
const RE_REQUIRE = new RegExp(`\\b(?:require|import)\\s*\\(\\s*${Q}([^'"\`]+)\\1\\s*\\)`, "g");

// post…/send…({ …, type: 'x' — 같은 객체 안(중첩 없음)에서 type 키를 찾는다.
// postMessage 직접 호출만이 아니라 보내기 래퍼(postEditorMessage · ns.Editor.post · sendToWebview …)도 잡는다 —
// 블록 에디터 웹뷰는 보내기를 전부 래퍼로 해서 직접 호출만 보면 ready·render-complete 등 본체 메시지가 빠졌다(2026-11-03 실측).
// 래퍼가 아닌 같은 이름 호출이 잡혀도 받는 쪽과 타입 문자열이 맞아야 선이 되므로 짝 없는 것은 사이드카로 간다.
const RE_SEND = new RegExp(`\\b[\\w$]*(?:post|Post|send|Send)[\\w$]*\\s*\\(\\s*\\{[^{}]*?\\btype\\s*:\\s*${Q}${NAME}\\1`, "g");
const RE_RECV_EQ = new RegExp(`\\.type\\s*===?\\s*${Q}${NAME}\\1`, "g");
const RE_RECV_CASE = new RegExp(`\\bcase\\s+${Q}${NAME}\\1\\s*:`, "g");
const RE_RECV_CONTEXT = /\bonDidReceiveMessage\b|addEventListener\(\s*['"]message['"]|\.onmessage\s*=/;

const RE_CMD_REGISTER = new RegExp(`\\bregister(?:TextEditor)?Command\\s*\\(\\s*${Q}${NAME}\\1`, "g");
const RE_CMD_EXECUTE = new RegExp(`\\bexecuteCommand\\s*\\(\\s*${Q}${NAME}\\1`, "g");
// 상수로 등록하는 명령 — registerCommand(RELATION_LINK_COMMANDS.start, …) 처럼 첫 인자가 문자열이 아닌 등록이 있는 파일에서,
// 상수로 선언된 명령 ID 문자열(`key: 'a.b.c'` · `const K = 'a.b.c'`)을 그 파일이 등록한 후보로 본다.
const RE_CMD_REGISTER_INDIRECT = /\bregister(?:TextEditor)?Command\s*\(\s*[A-Za-z_$]/;
const RE_CMD_CONSTANT = new RegExp(`(?:[\\w$]+\\s*:|\\b(?:const|let|var)\\s+[\\w$]+\\s*=)\\s*${Q}([A-Za-z][\\w-]*(?:\\.[\\w-]+){2,})\\1`, "g");

const RE_HOST_EVENT = /\bvscode\.(workspace|window|languages|debug|tasks|extensions|commands)\.(on(?:Did|Will)[A-Za-z]+)\b/g;
const RE_FS_WATCHER = /\bcreateFileSystemWatcher\s*\(/g;

// 전역 이름 공간(window.SELAB 같은) — 웹뷰 스크립트는 import 없이 전역 객체에 기능을 걸고(ns.MxGraph.X = …) 서로 부른다.
// 이 관계가 안 잡혀 블록 에디터 웹뷰 66 파일 중 65 개가 관계 0 으로 나왔다(2026-11-03 실측).
// 별칭: `const ns = (window.SELAB = window.SELAB || {})` · `const DS = window.SELAB?.Editor?.config` — 대문자로 시작하는 전역만 본다(window.innerWidth 제외).
const RE_GLOBAL_ALIAS = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(?\s*(?:window|globalThis)((?:\??\.[A-Za-z_$][\w$]*)+)/g;
const SEG = "\\??\\.[A-Za-z_$][\\w$]*";

function chainPath(chain) {
  return chain.replace(/\?/g, "").slice(1);
}

// 전역 이름 공간에 거는 경로(정의)와 쓰는 경로(사용)를 리턴한다. 경로는 전역 이름부터 점으로 이은 것(SELAB.MxGraph.MxFoldManager).
function globalRefs(code, starts) {
  const aliases = new Map([["window", ""], ["globalThis", ""]]);
  for (const m of code.matchAll(RE_GLOBAL_ALIAS)) {
    const p = chainPath(m[2]);
    if (/^[A-Z]/.test(p)) aliases.set(m[1], p);
  }
  const defines = new Map();
  const uses = new Map();
  if (aliases.size === 2 && !/\b(?:window|globalThis)\??\.[A-Z]/.test(code)) return { defines: [], uses: [] };
  const roots = [...aliases.keys()].map((a) => a.replace(/\$/g, "\\$")).join("|");
  const re = new RegExp(`(?<![\\w$.])(${roots})((?:${SEG})+)(\\s*=(?![=>]))?`, "g");
  for (const m of code.matchAll(re)) {
    const prefix = aliases.get(m[1]);
    const rest = chainPath(m[2]);
    const p = prefix ? `${prefix}.${rest}` : rest;
    if (!/^[A-Z]/.test(p)) continue;
    const target = m[3] ? defines : uses;
    if (!target.has(p)) target.set(p, lineOf(starts, m.index));
  }
  const list = (map) => [...map].map(([value, line]) => ({ value, line })).sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  return { defines: list(defines), uses: list(uses) };
}

// 가져다 쓰는 이름(관계도 표현 규칙 5 「선의 폭 = 경계를 넘어 쓰인 서로 다른 이름 수」, 2026-11-06) — 모듈 지정자마다 쓰는 이름을 모은다.
//   import { a, b as c } · import x · import * as ns · export { a } from · const { a, b: c } = require() · const x = require() · require().foo
//   통째로 받은 바인딩(x · ns)은 이 파일 안의 `x.이름` 사용을 센다. 이름을 못 찾으면 빈 목록(→ 폭 계산에서 모듈 하나로 센다).
const RE_ESM_CLAUSE = new RegExp(`(?:^|[;\\n])\\s*(?:import|export)\\s+([^'"\`;]+?)\\s+from\\s*${Q}([^'"\`]+)\\2`, "g");
const RE_CJS_BIND = new RegExp(`\\b(?:const|let|var)\\s+(\\{[^}]*\\}|[A-Za-z_$][\\w$]*)\\s*=\\s*require\\s*\\(\\s*${Q}([^'"\`]+)\\2\\s*\\)((?:\\.[A-Za-z_$][\\w$]*)?)`, "g");
const IDENT = /^[A-Za-z_$][\w$]*$/;

function braceNames(body) {
  return body.split(",").map((s) => s.trim()).filter(Boolean)
    .map((s) => s.replace(/^type\s+/, "").split(/\s+as\s+|\s*:\s*/)[0].trim())
    .filter((s) => IDENT.test(s) && s !== "default");
}

function memberUses(code, binding) {
  const out = new Set();
  const re = new RegExp(`(?<![\\w$.])${binding.replace(/\$/g, "\\$")}\\??\\.([A-Za-z_$][\\w$]*)`, "g");
  for (const m of code.matchAll(re)) out.add(m[1]);
  return out;
}

function importNames(code) {
  const bySpec = new Map();
  const add = (spec, names) => {
    if (!bySpec.has(spec)) bySpec.set(spec, new Set());
    for (const n of names) bySpec.get(spec).add(n);
  };
  for (const m of code.matchAll(RE_ESM_CLAUSE)) {
    const clause = m[1].trim();
    const names = new Set();
    const brace = clause.match(/\{([\s\S]*)\}/);
    if (brace) for (const n of braceNames(brace[1])) names.add(n);
    const star = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (star) for (const n of memberUses(code, star[1])) names.add(n);
    const def = clause.replace(/\{[\s\S]*\}/, "").replace(/\*\s+as\s+[A-Za-z_$][\w$]*/, "").replace(/^type\s+/, "").split(",")[0].trim();
    if (IDENT.test(def)) {
      const uses = memberUses(code, def);
      if (uses.size) for (const n of uses) names.add(n);
      else names.add("default");
    }
    add(m[3], names);
  }
  for (const m of code.matchAll(RE_CJS_BIND)) {
    const names = new Set();
    if (m[4]) names.add(m[4].slice(1));
    else if (m[1].startsWith("{")) for (const n of braceNames(m[1].slice(1, -1))) names.add(n);
    else for (const n of memberUses(code, m[1])) names.add(n);
    add(m[3], names);
  }
  return bySpec;
}

function collect(text, starts, re, group) {
  const found = [];
  for (const m of text.matchAll(re)) found.push({ value: m[group], line: lineOf(starts, m.index) });
  return found;
}

// 파일 머리 30줄 안의 설명 주석 첫 줄(저작권·도구 지시 제외)을 리턴한다. 없으면 null.
function headerDescription(src) {
  for (const raw of src.split("\n").slice(0, 30)) {
    const m = raw.match(/^\s*(?:\/\*+|\*+|\/\/+)\s*(.*?)\s*(?:\*+\/)?\s*$/);
    if (!m) continue;
    const text = m[1].replace(/^-\+?-*\+?-?$/, "").trim();
    if (!text || /^[=*\-_/+|]+$/.test(text)) continue;
    if (/copyright|license|eslint|@ts-|use strict|^@\w+/i.test(text)) continue;
    if (text.length < 6) continue;
    return text.length > 160 ? `${text.slice(0, 157)}…` : text;
  }
  return null;
}

// 파일 본문에서 사실을 뽑아 리턴한다.
function extractFacts(src) {
  const code = stripComments(src);
  const starts = lineStarts(code);
  const events = [];
  for (const m of code.matchAll(RE_HOST_EVENT)) events.push({ value: `${m[1]}.${m[2]}`, line: lineOf(starts, m.index) });
  for (const m of code.matchAll(RE_FS_WATCHER)) events.push({ value: "workspace.createFileSystemWatcher", line: lineOf(starts, m.index) });
  const globals = globalRefs(code, starts);
  const namesBySpec = importNames(code);
  const withNames = (imp) => {
    const names = namesBySpec.get(imp.value);
    return names && names.size ? { ...imp, names: [...names].sort() } : imp;
  };
  return {
    globalDefines: globals.defines,
    globalUses: globals.uses,
    imports: [
      ...collect(code, starts, RE_IMPORT_FROM, 2),
      ...collect(code, starts, RE_IMPORT_BARE, 2),
      ...collect(code, starts, RE_REQUIRE, 2),
    ].map(withNames),
    sends: collect(code, starts, RE_SEND, 2),
    receives: [...collect(code, starts, RE_RECV_EQ, 2), ...collect(code, starts, RE_RECV_CASE, 2)],
    receivesMessages: RE_RECV_CONTEXT.test(code),
    commandsRegistered: collect(code, starts, RE_CMD_REGISTER, 2),
    commandConstants: RE_CMD_REGISTER_INDIRECT.test(code) ? collect(code, starts, RE_CMD_CONSTANT, 2) : [],
    commandsExecuted: collect(code, starts, RE_CMD_EXECUTE, 2),
    hostEvents: events,
    description: headerDescription(src),
  };
}

module.exports = { extractFacts, stripComments, headerDescription };
