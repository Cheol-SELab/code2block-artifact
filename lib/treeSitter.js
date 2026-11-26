"use strict";

/*----------------------------------------------------------------------------+-
[code2block/treeSitter] tree-sitter 파서 로딩 — 시작 때 한 번 비동기로 불러 두고, 이후 동기로 파싱한다
-+----------------------------------------------------------------------------+-
- 왜 이렇게 나눴나
  * web-tree-sitter 의 Parser.init · Language.load 는 비동기인데, extractFacts() 와 그 호출처(구조층)는 동기다.
    parser.parse() 는 동기라서 「loadParsers() 를 먼저 await → 이후 parse() 는 동기」로 푼다.
- 원칙
  * 문법 파일·패키지가 없으면 정규식으로 조용히 넘어가지 않고 멈춘다(예외). 고칠 명령을 문장에 담는다.
  * 판(web-tree-sitter · tree-sitter-wasms)은 versions() 로 내보내 구조층·출처에 남긴다 — 같은 판이면 같은 결과다.
- 문법: .ts → typescript · .tsx → tsx · 나머지(.js .jsx .mjs .cjs) → javascript(JSX 포함)
-+----------------------------------------------------------------------------*/

const fs = require("fs");
const path = require("path");

const SKILL_DIR = path.resolve(__dirname, "..");
const INSTALL_HINT = `cd ${SKILL_DIR} && npm ci`;
const GRAMMARS = ["javascript", "typescript", "tsx"];

let state = null; // { Parser, parsers: Map<grammar, Parser>, versions }

function grammarOf(file) {
  const ext = path.extname(String(file || "")).toLowerCase();
  if (ext === ".ts" || ext === ".mts" || ext === ".cts") return "typescript";
  if (ext === ".tsx") return "tsx";
  return "javascript";
}

// 패키지 판 — exports 가 package.json 을 막는 패키지(web-tree-sitter)도 있어 본체 위치에서 위로 찾는다.
function packageVersion(name) {
  try {
    return JSON.parse(fs.readFileSync(require.resolve(`${name}/package.json`, { paths: [SKILL_DIR] }), "utf8")).version;
  } catch {
    // exports 가 막았다 — 본체 위치에서 찾는다
  }
  try {
    let dir = path.dirname(require.resolve(name, { paths: [SKILL_DIR] }));
    for (let i = 0; i < 4; i++, dir = path.dirname(dir)) {
      const file = path.join(dir, "package.json");
      if (!fs.existsSync(file)) continue;
      const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
      if (pkg.name === name) return pkg.version;
    }
  } catch {
    // 아래 null
  }
  return null;
}

// 처음 실행에 패키지가 없으면 이 스킬 폴더에서 `npm ci` 를 한 번 돌린다(2026-11-17 — 새 체크아웃마다 손으로 설치하던 것을 없앤다).
// 판은 package-lock.json 으로 고정되므로 결과는 손으로 설치한 것과 같다. 끄기: SELAB_C2B_NO_AUTO_INSTALL=1(그러면 지금처럼 멈춘다).
// 설치가 실패하면 조용히 넘어가지 않고 아래 원래 오류(고칠 명령 포함)로 멈춘다.
function hasPackages() {
  try {
    require.resolve("web-tree-sitter", { paths: [SKILL_DIR] });
    require.resolve("tree-sitter-wasms/package.json", { paths: [SKILL_DIR] });
    return true;
  } catch {
    return false;
  }
}
function autoInstall() {
  if (!hasPackages()) throw new Error("Install pinned dependencies first: npm ci --ignore-scripts");
}

// 파서를 불러 둔다. 여러 번 불러도 한 번만 일한다.
async function loadParsers() {
  if (state) return state.versions;
  autoInstall();
  let ts;
  try {
    ts = require(require.resolve("web-tree-sitter", { paths: [SKILL_DIR] }));
  } catch (e) {
    throw new Error(`tree-sitter 추출기에 필요한 web-tree-sitter 가 없습니다 — ${INSTALL_HINT} (${e.code || e.message})`);
  }
  const { Parser, Language } = ts;
  const runtimeDir = path.dirname(require.resolve("web-tree-sitter", { paths: [SKILL_DIR] }));
  let wasmDir;
  try {
    wasmDir = path.join(path.dirname(require.resolve("tree-sitter-wasms/package.json", { paths: [SKILL_DIR] })), "out");
  } catch {
    throw new Error(`tree-sitter 추출기에 필요한 tree-sitter-wasms 가 없습니다 — ${INSTALL_HINT}`);
  }
  await Parser.init({ locateFile: (name) => path.join(runtimeDir, name) });
  const parsers = new Map();
  for (const g of GRAMMARS) {
    const wasm = path.join(wasmDir, `tree-sitter-${g}.wasm`);
    if (!fs.existsSync(wasm)) throw new Error(`문법 파일이 없습니다: ${wasm} — ${INSTALL_HINT}`);
    const parser = new Parser();
    parser.setLanguage(await Language.load(wasm));
    parsers.set(g, parser);
  }
  const versions = { "web-tree-sitter": packageVersion("web-tree-sitter"), "tree-sitter-wasms": packageVersion("tree-sitter-wasms"), grammars: [...GRAMMARS] };
  state = { parsers, versions };
  return versions;
}

function isLoaded() {
  return state !== null;
}

// 본문을 파싱해 구문 트리를 리턴한다(동기). loadParsers() 를 먼저 끝내야 한다.
// 트리는 WASM 메모리를 쓰므로 다 쓴 뒤 tree.delete() 를 부른다.
function parse(src, file) {
  if (!state) throw new Error("tree-sitter 파서를 아직 불러오지 않았습니다 — loadParsers() 를 먼저 await 하세요");
  return state.parsers.get(grammarOf(file)).parse(src);
}

function versions() {
  return state ? state.versions : null;
}

module.exports = { loadParsers, isLoaded, parse, versions, grammarOf };
