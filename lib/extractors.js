"use strict";

/*----------------------------------------------------------------------------+-
[code2block/extractors] 사실 추출기 고르기 — regex(비교군 A, 기본) · tree-sitter(비교군 B) · tree-sitter-parser(절제 변형 B0)
-+----------------------------------------------------------------------------+-
- 세 추출기는 같은 모양의 사실을 돌려준다(extractJs.js · extractTs.js 머리말). 구조층 이후는 어느 것이든 그대로다.
- 기본은 tree-sitter 다(2026-11-16 사용자 결정 — 비교·절제·일반화 실험 뒤). 정규식은 `--extractor regex` 로 고른다(기준선·비교용). 이전 문구: 바꿀지는 비교 실험 결과를 보고 정한다(2026-11-16 사용자 결정).
- tree-sitter-parser(B0)는 같은 파서로 추가 규칙(메시지 처리 함수 판정 · 같은 파일 상수 명령 풀기 · HTML 문자열 재파싱)을 끈 절제 변형이다 —
  파서 효과와 규칙 효과를 가르는 실험용(extractTs.js 머리말 「절제 변형 B0」). 기본값·tree-sitter 의 동작은 바뀌지 않는다.
- tree-sitter 계열은 파서를 비동기로 불러 둬야 한다: prepareExtractor() 를 await 한 뒤 구조층을 돌린다.
  불러 두지 않고 고르면 정규식으로 넘어가지 않고 멈춘다(예외).
- info 는 구조층(structure.extractor)과 출처에 남긴다 — 어떤 추출기·어떤 판으로 그린 그림인지.
-+----------------------------------------------------------------------------*/

const regex = require("./extractJs");
const treeSitter = require("./treeSitter");

const EXTRACTORS = ["regex", "tree-sitter", "tree-sitter-parser"];
const DEFAULT_EXTRACTOR = "tree-sitter";

function checkName(name) {
  if (!EXTRACTORS.includes(name)) throw new Error(`추출기는 ${EXTRACTORS.join(" · ")} 중 하나입니다: ${name}`);
}

// 이름으로 추출기를 돌려준다(동기). { name, extractFacts(src, file), info }
function resolveExtractor(name = DEFAULT_EXTRACTOR) {
  checkName(name);
  if (name === "regex") {
    return { name, extractFacts: (src) => regex.extractFacts(src), info: { name, module: "extractJs.js" } };
  }
  if (!treeSitter.isLoaded()) throw new Error(`${name} 추출기를 쓰려면 prepareExtractor('${name}') 를 먼저 await 해야 합니다`);
  const ts = require("./extractTs");
  if (name === "tree-sitter-parser") {
    return { name, extractFacts: (src, file) => ts.extractFacts(src, { file, rules: false }), info: { name, module: "extractTs.js", rules: false, ...treeSitter.versions() } };
  }
  return { name, extractFacts: (src, file) => ts.extractFacts(src, { file }), info: { name, module: "extractTs.js", ...treeSitter.versions() } };
}

// 필요한 준비(파서 로딩)를 끝내고 추출기를 돌려준다.
async function prepareExtractor(name = DEFAULT_EXTRACTOR) {
  checkName(name);
  if (name !== "regex") await treeSitter.loadParsers();
  return resolveExtractor(name);
}

module.exports = { EXTRACTORS, DEFAULT_EXTRACTOR, resolveExtractor, prepareExtractor };
