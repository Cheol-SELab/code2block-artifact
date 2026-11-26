"use strict";

const { resolveImport } = require("./coarsen");

/*----------------------------------------------------------------------------+-
[code2block/internal] 입력 폴더 안 파일끼리 가져다 쓰기도 의존으로 긋는다(선택 — `--internal`)
-+----------------------------------------------------------------------------+-
- 왜(2026-11-05 사용자 지시 「가져다 쓰게 해서 만들어 봐」)
  * 기본 규칙(계획서 M2)은 입력 폴더 안 파일끼리 가져다 쓰거나 전역으로 부르는 것을 긋지 않고 기록에만 남긴다.
    그래서 블록 에디터 패키지는 블록 147 개 중 129 개가 혼자 보였다 — 그중 107 개가 이 두 관계만 가진 파일이었다.
- 규칙
  * 파일이 입력 폴더 안 다른 파일을 가져다 쓰거나(상대 경로로 풀리는 것) 그 파일이 정의한 전역을 부르면,
    쓰는 파일 → 쓰이는 파일로 의존을 하나 긋는다. 같은 파일 쌍이면 가져다 쓰기와 전역 부르기를 합쳐 하나다.
  * 별칭으로 가져다 쓴 것(`@/…`)은 어느 파일인지 못 풀어 그대로 기록에만 남는다.
  * 폴더 단위 개요에는 쓰지 않는다 — 그쪽은 이미 같은 관계를 폴더끼리 모아 긋는다.
- 원칙: 입력 구조층은 바꾸지 않고 사본을 리턴한다 · 정렬(같은 입력이면 같은 출력).
-+----------------------------------------------------------------------------*/

function byKey(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// 파일 단위 구조층에 「입력 폴더 안 파일끼리의 의존」을 더한 사본을 리턴한다.
function addInternalDependencies(structure) {
  if (structure.unit === "folder") throw new Error("폴더 단위 개요에는 쓰지 않는다 — 이미 폴더끼리 모아 긋는다");
  const side = structure.sidecar || {};
  const files = new Set(structure.blocks.map((b) => b.path));
  const pairs = new Map();
  const add = (from, to, kind, evidence) => {
    if (!from || !to || from === to) return;
    const key = `${from}\0${to}`;
    if (!pairs.has(key)) pairs.set(key, { from, to, kinds: new Set(), files: [] });
    const p = pairs.get(key);
    p.kinds.add(kind);
    if (!p.files.some((f) => f.path === evidence.path && f.line === evidence.line)) p.files.push(evidence);
  };
  let unresolved = 0;
  for (const imp of side.internalImports || []) {
    const to = resolveImport(imp.from, imp.spec, files);
    if (to) add(imp.from, to, "import", { path: imp.from, line: imp.line });
    else unresolved++;
  }
  for (const g of side.globalRefs || []) add(g.from, g.to, "global", { path: g.from, line: g.line });

  const internal = [...pairs.values()]
    .map((p) => ({
      from: p.from,
      fromKind: "file",
      to: p.to,
      toKind: "block",
      internal: [...p.kinds].sort(byKey),
      files: p.files.sort((a, b) => byKey(`${a.path}\0${a.line}`, `${b.path}\0${b.line}`)),
    }))
    .sort((a, b) => byKey(`${a.from}\0${a.to}`, `${b.from}\0${b.to}`));

  return {
    ...structure,
    internalDependencies: true,
    dependencies: [...structure.dependencies, ...internal],
    sidecar: { ...side, internalDependencyStats: { pairs: internal.length, unresolvedImports: unresolved } },
  };
}

module.exports = { addInternalDependencies };
