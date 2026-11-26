"use strict";

const fs = require("fs");
const path = require("path");
const { buildStructure } = require("./structure");
const { renderSysml, renderSelab, relationDiagramOf } = require("./render");
const { applyRelationRules } = require("./relationView");
const { relationFacts, attachCoreConcepts, enrichRelations } = require("./relationEnrich");
const { enrichStructure } = require("./enrich");
const { coarsenStructure } = require("./coarsen");
const { addInternalDependencies } = require("./internal");

/*----------------------------------------------------------------------------+-
[code2block] 소스 코드 폴더 → SV 블록(블록 에디터) 변환
-+----------------------------------------------------------------------------+-
- 연동 모듈:
  * 1단계 로직: collect · extractJs · workspace → structure(구조층) → (선택) coarsen(폴더 단위 개요 · 자잘한 선은 사이드카)
  * (선택) internal — 입력 폴더 안 파일끼리 가져다 쓰기·전역 부르기도 의존으로(파일 단위, --internal)
  * 2단계 AI: enrich(보강층 — 설명 · 아이템 표시 이름 · 연결 후보, LLM 호출은 주입)
  * render(.sysml · .selab)
  * validate(검증 L0 — 구조층 계약) · evaluate(정답 대조 — 인터페이스 재현율·정밀도)
- 기능:
  * convertFolder(inputDir, { outDir, workspaceRoot, viewDir }) — 1단계만(결정적)
  * convertFolderEnriched(inputDir, { …, llm, model }) — 1단계 → 2단계. 같은 입력이면 이전 AI 결과를 재사용
  * 산출: <outDir>/<이름>_sv.sysml · <viewDir>/<이름>_sv.selab · <metaDir>/<이름>_sv.json(구조층 + 보강 사이드카)
          · (2단계) <metaDir>/<이름>_sv.enrich.json(AI 응답 기록 — 모델 · 프롬프트 판 · 입력 해시 · 재시도)
    결과 폴더에는 .sysml 만 두고 기록(JSON)은 하위 폴더 <outDir>/meta 에 모은다(2026-11-05 사용자 지시 — metaDir 로 바꾼다)
- 원칙
  * 독립 모듈이다 — vscode 도, 블록 에디터 확장 본체(`src/extension.js` 이하)도 부르지 않고 확장 본체도 이 모듈을 부르지 않는다
    (계획서 결정 D2 — 2026-11-02 위치를 se-agent 에서 블록 에디터 패키지로 옮겼다. 번들에 안 들어간다).
    제품 명령·라우트에는 아직 연결하지 않는다.
  * 구조층은 결정적이고, AI 는 그 뒤에 보강만 한다(결정 D12).
- 설계 문서: packages/selab-block-editor/docs/work/source-code2block-plan-20261029.md
-+----------------------------------------------------------------------------*/

// 결과 폴더 안 기록 폴더 이름 — 결과 폴더에는 .sysml 만 남긴다
const META_DIR = "meta";

// options.unit === "folder" 면 폴더 단위 개요(coarsen)로 접는다 — 파일 단위 산출과 이름이 갈린다(<이름>_sv_folder).
// options.internal 이면(파일 단위만) 입력 폴더 안 파일끼리 가져다 쓰기·전역 부르기도 의존으로 긋는다(internal.js).
// options.unit === "subsystem" 이면 폴더 단위 관계를 문턱 없이 모은 뒤 관계도 표현 규칙(relationView)을 적용한다 —
//   `.sysml` 은 폴더 단위와 같은 요소로 평범하게, 선 모양 정보는 `.selab` 관계도 칸으로(<이름>_sv_subsystem).
//   핵심 개념(바깥이 가장 많이 쓰는 이름 2~3개, 규칙 2)은 AI 없이 붙인다(relationEnrich.attachCoreConcepts).
function shape(structure, options) {
  if (options.unit === "subsystem") {
    const sub = applyRelationRules(coarsenStructure(structure, { minItems: 1, minImports: 1 }), options.policyData || null);
    return attachCoreConcepts(sub, relationFacts(sub, structure));
  }
  if (options.unit === "folder") return coarsenStructure(structure, { minItems: options.minItems, minImports: options.minImports });
  return options.internal ? addInternalDependencies(structure) : structure;
}

function outputPaths(structure, options) {
  const outDir = path.resolve(options.outDir || ".");
  // suffix: 같은 입력을 규칙을 바꿔 다시 만들 때 판을 올려 덮지 않는다(예: _v5)
  const unitSuffix = options.unit === "folder" ? "_folder" : options.unit === "subsystem" ? "_subsystem" : "";
  const stem = `${structure.input.name}_sv${unitSuffix}${options.suffix ? `_${options.suffix}` : ""}`;
  const viewDir = path.resolve(options.viewDir || path.join(outDir, "view"));
  const metaDir = path.resolve(options.metaDir || path.join(outDir, META_DIR));
  const workspaceRoot = path.resolve(options.workspaceRoot || outDir);
  const sysml = path.join(outDir, `${stem}.sysml`);
  return {
    stem,
    sysml,
    selab: path.join(viewDir, `${stem}.selab`),
    json: path.join(metaDir, `${stem}.json`),
    // AI 보강은 파일 단위 구조층에 붙으므로 단위와 관계없이 같은 기록을 재사용한다
    enrich: path.join(metaDir, `${structure.input.name}_sv.enrich.json`),
    // 서브시스템 관계도 보강(블록 책임 · 선 목적)은 단위 산출 이름을 따른다 — 판(suffix)마다 따로 남는다
    relationEnrich: path.join(metaDir, `${stem}.relation-enrich.json`),
    // 블록 · 선 단위 기억은 입력 하나에 하나 — 판(suffix)이 달라도 사실이 같은 블록 · 선은 같은 글을 쓴다(2026-11-09)
    relationMemory: path.join(metaDir, `${structure.input.name}_sv.relation-memory.json`),
    sysmlRel: path.relative(workspaceRoot, sysml).split(path.sep).join("/"),
  };
}

function writeOutputs(structure, paths) {
  fs.mkdirSync(path.dirname(paths.sysml), { recursive: true });
  fs.mkdirSync(path.dirname(paths.selab), { recursive: true });
  fs.mkdirSync(path.dirname(paths.json), { recursive: true });
  fs.writeFileSync(paths.sysml, renderSysml(structure), "utf8");
  fs.writeFileSync(paths.selab, renderSelab(paths.stem, paths.sysmlRel, relationDiagramOf(structure)), "utf8");
  fs.writeFileSync(paths.json, `${JSON.stringify(structure, null, 2)}\n`, "utf8");
}

// 입력 폴더를 1단계(구조층)만으로 변환해 산출 파일을 쓰고, 구조층과 파일 경로를 리턴한다.
// 계층 순위 정책 파일(관계도 표현 규칙 12, 결정 R7) — 서브시스템 단위만. options.policy 가 경로면 그 파일, false 면 쓰지 않음,
//   없으면 입력 폴더의 code2block.policy.json 이 있을 때 쓴다. 파일이 있는데 읽지 못하면 예외(정책을 조용히 버리지 않는다).
const POLICY_FILE = "code2block.policy.json";
function withPolicy(inputDir, options) {
  if (options.unit !== "subsystem" || options.policy === false || options.policyData) return options;
  const file = options.policy ? path.resolve(options.policy) : path.join(path.resolve(inputDir), POLICY_FILE);
  if (!fs.existsSync(file)) {
    if (options.policy) throw new Error(`정책 파일이 없습니다: ${file}`);
    return options;
  }
  return { ...options, policyData: JSON.parse(fs.readFileSync(file, "utf8")), policyFile: file };
}

function convertFolder(inputDir, rawOptions = {}) {
  const options = withPolicy(inputDir, rawOptions);
  const structure = shape(buildStructure(inputDir, options), options);
  const paths = outputPaths(structure, options);
  writeOutputs(structure, paths);
  return { structure, files: { sysml: paths.sysml, selab: paths.selab, json: paths.json } };
}

function readJsonIfAny(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// 1단계 → 2단계(AI 보강)로 변환해 산출 파일을 쓴다. options.llm 은 ({system,user}) → 응답 텍스트.
async function convertFolderEnriched(inputDir, rawOptions = {}) {
  const options = withPolicy(inputDir, rawOptions);
  const structure = buildStructure(inputDir, options);
  if (options.unit === "subsystem") return convertSubsystemEnriched(structure, options);
  const paths = outputPaths(structure, options);
  const cached = options.reuse === false ? null : readJsonIfAny(paths.enrich);
  const { record, enriched, reused } = await enrichStructure(structure, { llm: options.llm, model: options.model, cached });
  writeOutputs(shape(enriched, options), paths);
  if (!reused) fs.writeFileSync(paths.enrich, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  return {
    structure: shape(enriched, options),
    record,
    reused,
    files: { sysml: paths.sysml, selab: paths.selab, json: paths.json, enrich: paths.enrich },
  };
}

// 서브시스템 관계도 + AI 보강(블록 책임 · 선 목적, 관계도 표현 규칙 2 · 6). 파일 단위 보강(enrich.js)은 타지 않는다 —
//   입력은 AI 가 쓴 파일 설명이 아니라 사실(이름 · 머리 주석 · 명령 · 메시지)이다. 같은 입력이면 지난 결과를 재사용한다.
async function convertSubsystemEnriched(structure, options) {
  const sub = shape(structure, options);
  const facts = relationFacts(sub, structure);
  const paths = outputPaths(sub, options);
  // --no-reuse 는 기억도 읽지 않는다(새로 묻는다) — 대신 새 답으로 기억을 갈아 쓴다
  const cached = options.reuse === false ? null : readJsonIfAny(paths.relationEnrich);
  const memory = options.reuse === false ? null : readJsonIfAny(paths.relationMemory);
  const { record, enriched, reused, memory: nextMemory } = await enrichRelations(sub, facts, { llm: options.llm, model: options.model, cached, memory });
  writeOutputs(enriched, paths);
  if (!reused) fs.writeFileSync(paths.relationEnrich, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  if (nextMemory) fs.writeFileSync(paths.relationMemory, `${JSON.stringify(nextMemory, null, 2)}\n`, "utf8");
  return { structure: enriched, record, reused, files: { sysml: paths.sysml, selab: paths.selab, json: paths.json, enrich: paths.relationEnrich } };
}

module.exports = {
  META_DIR,
  convertFolder,
  convertFolderEnriched,
  buildStructure,
  coarsenStructure,
  renderSysml,
  renderSelab,
  // 검증 L0 · 정답 대조 — 일괄 실행기(scripts/code2block-batch.js)가 쓴다
  validateStructure: require("./validate").validateStructure,
  evaluateStructure: require("./evaluate").evaluateStructure,
  compareGolds: require("./evaluate").compareGolds,
};
