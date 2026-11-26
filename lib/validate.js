"use strict";

const fs = require("fs");
const path = require("path");
const { STRUCTURE_SCHEMA } = require("./structure");

/*----------------------------------------------------------------------------+-
[code2block/validate] 검증 L0 — 구조층이 계약을 지키는가(계획서 §6.1 L0)
-+----------------------------------------------------------------------------+-
- 기능
  * validateStructure(structure, { inputDir }) — 구조층(파일 단위 · 폴더 단위 모두)을 검사해 판정 기록을 리턴한다.
- 무엇을 보나(검사 ID 는 판정 기록 · 문서 · 논문 RQ1 표와 1:1)
  * C1 계약 이름 · C2 ID 형식과 중복 · C3 인터페이스 끝이 실재 · C4 아이템 방향이 그 인터페이스의 끝 ·
    C5 같은 (채널, 끝 쌍) 인터페이스 중복 없음 · C6 의존 끝이 실재 · C7 근거 파일·줄이 실재 ·
    C8 선이 하나도 닿지 않는 외부 블록 없음
- 원칙
  * 판정만 한다 — 구조층을 고치지 않는다. 실패는 예시 몇 개와 개수로 남긴다(조용히 넘기지 않는다).
  * inputDir 을 안 주면 C7 의 줄 범위는 건너뛰고 그 사실을 기록에 남긴다(통과로 세지 않는다).
- 범위 밖: rust-lsp 진단(L1) · 블록 규칙(L2) · 렌더 손실(L3) — 렌더 프로브가 본다
-+----------------------------------------------------------------------------*/

const VALIDATION_SCHEMA = "code-sv-validation-v0.1";
const MAX_EXAMPLES = 5;

function makeCheck(id, name) {
  const failures = [];
  return {
    fail(detail) {
      failures.push(detail);
    },
    result(extra = {}) {
      return { id, name, pass: failures.length === 0, failures: failures.length, examples: failures.slice(0, MAX_EXAMPLES), ...extra };
    },
  };
}

function lineCounter(inputDir) {
  const cache = new Map();
  return (rel) => {
    if (!cache.has(rel)) {
      let n = null;
      try {
        n = fs.readFileSync(path.join(inputDir, rel), "utf8").split("\n").length;
      } catch {
        n = null;
      }
      cache.set(rel, n);
    }
    return cache.get(rel);
  };
}

// 구조층을 검사해 판정 기록을 리턴한다.
function validateStructure(structure, options = {}) {
  const checks = [];
  const blocks = structure.blocks || [];
  const externals = structure.externals || [];
  const interfaces = structure.interfaces || [];
  const dependencies = structure.dependencies || [];
  const blockPaths = new Set(blocks.map((b) => b.path));
  const externalNames = new Set(externals.map((e) => e.name));
  const folders = new Set(structure.folders || []);
  const endExists = (end) => (end.startsWith("file:") ? blockPaths.has(end.slice(5)) : end.startsWith("external:") ? externalNames.has(end.slice(9)) : false);

  // C1 계약 이름
  const c1 = makeCheck("C1", "구조층 계약 이름이 맞다");
  if (structure.schema !== STRUCTURE_SCHEMA) c1.fail(`schema=${structure.schema}`);
  checks.push(c1.result());

  // C2 ID 형식과 중복
  const c2 = makeCheck("C2", "ID 형식이 맞고 겹치지 않는다");
  const seen = new Set();
  for (const [list, prefix] of [[blocks, "SC"], [externals, "SX"], [interfaces, "SL"]]) {
    for (const x of list) {
      if (!new RegExp(`^${prefix}-\\d{3,}$`).test(x.id || "")) c2.fail(`형식: ${x.id}`);
      if (seen.has(x.id)) c2.fail(`중복: ${x.id}`);
      seen.add(x.id);
    }
  }
  const pathSeen = new Set();
  for (const b of blocks) {
    if (pathSeen.has(b.path)) c2.fail(`블록 경로 중복: ${b.path}`);
    pathSeen.add(b.path);
  }
  checks.push(c2.result());

  // C3 인터페이스 끝이 실재 · C4 아이템 방향 · C5 중복
  const c3 = makeCheck("C3", "인터페이스의 양 끝이 블록·외부 블록으로 실재한다");
  const c4 = makeCheck("C4", "아이템이 그 인터페이스의 한 끝에서 다른 끝으로 간다");
  const c5 = makeCheck("C5", "같은 (채널, 끝 쌍) 인터페이스가 둘 이상 없다");
  const ifaceKeys = new Set();
  for (const iface of interfaces) {
    const ends = iface.ends || [];
    if (ends.length !== 2 || ends[0] === ends[1]) c3.fail(`${iface.id}: 끝 ${ends.join(" · ")}`);
    for (const e of ends) if (!endExists(e)) c3.fail(`${iface.id}: 없는 끝 ${e}`);
    if (!(iface.items || []).length) c4.fail(`${iface.id}: 아이템 0`);
    for (const item of iface.items || []) {
      const ok = ends.includes(item.from) && ends.includes(item.to) && item.from !== item.to;
      if (!ok) c4.fail(`${iface.id} '${item.name}': ${item.from} → ${item.to}`);
    }
    // 서브시스템 관계도는 메시지 인터페이스를 오가는 방향마다 나눈다(`direction`, 관계도 표현 규칙 4) — 방향이 다르면 중복이 아니다.
    //   한 방향 인터페이스는 아이템이 모두 그 방향이어야 한다.
    const key = `${iface.channel}\0${[...ends].sort().join("\0")}\0${iface.direction || ""}`;
    if (ifaceKeys.has(key)) c5.fail(`${iface.id}: ${iface.channel} ${ends.join(" · ")}`);
    if (iface.direction && (iface.items || []).some((it) => `${it.from}->${it.to}` !== iface.direction)) c5.fail(`${iface.id}: 방향 ${iface.direction} 밖 아이템`);
    ifaceKeys.add(key);
  }
  checks.push(c3.result(), c4.result(), c5.result());

  // C6 의존 끝이 실재 — 파일 단위: from = 최상위 폴더(folder) 또는 파일(file), to = 외부 블록
  //                    폴더 단위: from = 폴더 블록 경로, to = 폴더 블록(block) 또는 외부 블록(external)
  const c6 = makeCheck("C6", "의존의 양 끝이 실재한다");
  for (const d of dependencies) {
    const fromOk = d.fromKind === "folder" ? folders.has(d.from) : blockPaths.has(d.from);
    const toOk = d.toKind === "block" ? blockPaths.has(d.to) : externalNames.has(d.to);
    if (!fromOk) c6.fail(`from 없음: ${d.from}`);
    if (!toOk) c6.fail(`to 없음: ${d.to}`);
    if (d.toKind === "block" && d.from === d.to) c6.fail(`자기 자신: ${d.from}`);
  }
  checks.push(c6.result());

  // C7 근거 — 아이템 근거 · 의존 근거의 파일이 입력 폴더 안 소스이고 줄이 그 파일 안이다
  const c7 = makeCheck("C7", "근거(파일:줄)가 실재한다");
  const sourceFiles = new Set(structure.unit === "folder" ? blocks.flatMap((b) => b.files || []) : blocks.map((b) => b.path));
  const lines = options.inputDir ? lineCounter(options.inputDir) : null;
  let evidenceCount = 0;
  const checkEvidence = (ev, where) => {
    evidenceCount++;
    if (!ev || !sourceFiles.has(ev.path)) {
      c7.fail(`${where}: 소스 밖 ${ev && ev.path}`);
      return;
    }
    if (!Number.isInteger(ev.line) || ev.line < 1) {
      c7.fail(`${where}: 줄 ${ev.line}`);
      return;
    }
    if (lines) {
      const n = lines(ev.path);
      if (n === null || ev.line > n) c7.fail(`${where}: ${ev.path}:${ev.line} (파일 ${n === null ? "읽기 실패" : `${n}줄`})`);
    }
  };
  for (const iface of interfaces) for (const item of iface.items || []) for (const ev of item.evidence || []) checkEvidence(ev, `${iface.id} '${item.name}'`);
  for (const d of dependencies) for (const ev of d.files || d.imports || []) checkEvidence({ path: ev.path || ev.from, line: ev.line }, `의존 ${d.from}→${d.to}`);
  checks.push(c7.result({ evidence: evidenceCount, lineRangeChecked: Boolean(lines) }));

  // C8 외부 블록은 선이 닿아야 한다
  const c8 = makeCheck("C8", "선이 하나도 닿지 않는 외부 블록이 없다");
  const used = new Set();
  for (const iface of interfaces) for (const e of iface.ends || []) if (e.startsWith("external:")) used.add(e.slice(9));
  for (const d of dependencies) if (d.toKind !== "block") used.add(d.to);
  for (const e of externals) if (!used.has(e.name)) c8.fail(e.name);
  checks.push(c8.result());

  return {
    schema: VALIDATION_SCHEMA,
    layer: "L0",
    unit: structure.unit || "file",
    pass: checks.every((c) => c.pass),
    checks,
    skipped: lines ? [] : ["C7 줄 범위 — inputDir 없음"],
  };
}

module.exports = { validateStructure, VALIDATION_SCHEMA };
