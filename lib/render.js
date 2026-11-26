"use strict";

/*----------------------------------------------------------------------------+-
[code2block/render] 구조층 → 블록 에디터 UI 문법 `.sysml` + `.selab`
-+----------------------------------------------------------------------------+-
- 형식(계획서 결정 D1)
  * 입력 폴더 = 최상위 `package`, 하위 폴더 = 중첩 `package`, 파일 = `#Component part`
  * 외부 블록 = 최상위 `#Component part`(ExternalSystem · 호스트는 EnablingSystem)
  * 인터페이스 = 양쪽 블록에 `port` + `interface … connect A.Port to B.Port;`
    아이템 = `flow of '<이름>' from <보내는 쪽>.Port to <받는 쪽>.Port;`
  * 의존 = `dependency from <전체 경로> to <전체 경로>;`
- 원칙
  * 연결·인터페이스에 본문을 두지 않는다 — 본문 있는 connection 은 블록 에디터가 블록으로 그린다(§4.1 실측).
  * 같은 구조층이면 같은 텍스트다.
-+----------------------------------------------------------------------------*/

const { L, getLang } = require("./lang");

function quote(name) {
  return `'${String(name).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

function qn(relPath) {
  return relPath.split("/").map(quote).join("::");
}

// 그릴 블록 목록. 서브시스템 관계도는 묶음(최상위 폴더 package)에 넣지 않고 **최상위에 펼친다** — 관계도 표현 규칙 예시 2 는
//   상자를 순위별 가로 띠에 바로 놓고(아래가 안쪽) 묶음 상자를 그리지 않는다. 묶음이 있으면 띠가 상자를 뚫고 지나야 해서 블록 에디터가
//   묶음끼리 층 줄을 못 맞춘다(계획서 §6.4, 2026-11-06). 이름은 폴더 경로를 그대로 쓴다(`media/editor/mxgraph` · `src 직속`).
//   AI 보강은 펼치기 전 이름으로 질문하므로 여기서만 바꾼다(기록 재사용).
//   ⚠️ 2026-11-09 「묶음 상자를 세로 기둥으로 두고 띠를 가로질러 맞추기」를 시도했다가 **되돌렸다** — 띠 뒤 선 다시 그리기가 상자 안 블록을 뚫어
//   관통 3 → 9 · 교차쌍 52 → 97(기존 1차 관계도)이 났다(사용자 결정: 펼침을 기본으로).
//   ★2026-11-09 — 펼친 블록을 **루트와 같은 이름의 패키지 하나**에 담는다(사용자 지시 *「루트 패키지를 한 번 더 똑같은 이름으로 만들어
//   그 안에 블록들을 넣게」*). 블록 에디터는 맨 바깥 루트 패키지를 그림에서 숨기므로, 이 한 겹이 「입력 폴더」를 상자로 보이게 한다.
//   밖 패키지 블록은 그 상자 밖에 둔다. 배치 엔진의 순위 띠는 묶음 한 겹까지 받는다(block-layout `rankBands`).
function drawnBlocks(structure) {
  if (structure.unit !== "subsystem") return structure.blocks;
  const wrap = structure.input.name;
  return structure.blocks.map((b) => (!b.folder || / 직속$/.test(b.name) ? { ...b, folder: wrap } : { ...b, folder: wrap, name: `${b.folder}/${b.name}` }));
}

// renderSysml 이 루트 안에 「<패키지 이름>」 package 를 따로 한 겹 두는가 — 서브시스템 관계도는 drawnBlocks 가 이미 블록의 폴더를
//   「<패키지 이름>」 으로 두어 같은 한 겹이 생기므로 두지 않는다(겹치면 두 겹이 된다). 결과는 두 단위 모두 'Code-to-<이름>'::'<이름>'::블록.
function wrapsInner(structure) {
  return structure.unit !== "subsystem";
}

// 블록 경로 → 루트 패키지 기준 참조. 파일 블록은 경로 그대로(폴더::파일)이고,
// 폴더 단위 개요(coarsen)의 블록은 최상위 package 안 part 라 경로와 다르다('media'::'editor/mxgraph').
function blockRefs(structure) {
  return new Map(drawnBlocks(structure).map((b) => [b.path, b.folder ? `${qn(b.folder)}::${quote(b.name)}` : quote(b.name)]));
}

// 인터페이스 끝('file:<경로>' · 'external:<이름>')을 루트 패키지 기준 참조로 바꾼다.
function endRef(end, refs) {
  if (!end.startsWith("file:")) return quote(end.slice(9));
  const p = end.slice(5);
  return (refs && refs.get(p)) || qn(p);
}

function attributes(indent, puid, componentType, systemRole) {
  return [
    `${indent}attribute :>> puid = "${puid}";`,
    `${indent}attribute :>> componentType = ComponentTypeKind::${componentType};`,
    `${indent}attribute :>> systemRole = SystemRoleKind::${systemRole};`,
  ];
}

function portName(n) {
  return n === 0 ? "Port" : `Port_${n}`;
}

// 블록마다 인터페이스 순서대로 포트 이름을 붙인다(UI 와 같은 Port · Port_1 …, 포트 쌍마다 인터페이스 하나).
function assignPorts(interfaces) {
  const count = new Map();
  const portOf = new Map();
  for (const iface of interfaces) {
    for (const end of iface.ends) {
      const n = count.get(end) || 0;
      count.set(end, n + 1);
      portOf.set(`${iface.id}\0${end}`, portName(n));
    }
  }
  return { count, portOf };
}

// doc 주석 안에서 주석이 닫히지 않게 `*/` 를 끊고 한 줄로 만든다.
function docText(text) {
  return String(text).replace(/\*\//g, "* /").replace(/\s+/g, " ").trim();
}

function pushPart(lines, indent, name, attrs, ports, summary) {
  lines.push(`${indent}#Component`);
  lines.push(`${indent}part ${quote(name)} {`);
  if (summary) lines.push(`${indent}    doc /* ${docText(summary)} */`);
  lines.push(...attrs);
  for (let p = 0; p < ports; p++) {
    lines.push(`${indent}    port ${portName(p)} {`);
    lines.push(`${indent}    }`);
  }
  lines.push(`${indent}}`);
}

// ★루트 패키지는 'Code-to-<패키지 이름>' 이고, 그 안에 package '<패키지 이름>' 을 두어 **패키지 안 블록**을 담는다 — 외부 블록(밖 패키지 ·
//   VS Code 호스트)은 루트에 둔다(2026-11-09 사용자 지시 「루트 패키지에 패키지 이름으로 하나 더 · 루트 패키지 자체는 Code-to-<패키지명>」).
//   그래서 그림에서 「이 패키지의 블록」과 「밖」이 상자 하나로 갈린다(블록 에디터는 루트 패키지를 숨기고 그 자식을 최상위로 올린다).
function codeRoot(structure) {
  return `Code-to-${structure.input.name}`;
}

// 구조층을 `.sysml` 텍스트로 바꿔 리턴한다.
function renderSysml(structure) {
  const { count, portOf } = assignPorts(structure.interfaces);
  const refs = blockRefs(structure);
  const root = structure.input.name;
  const top = codeRoot(structure);
  const wrap = wrapsInner(structure);
  const lines = wrap ? [`package ${quote(top)} {`, `    package ${quote(root)} {`] : [`package ${quote(top)} {`];
  // 패키지 안 블록 참조 — 루트('Code-to-…') 기준이라 '<이름>':: 를 앞에 붙인다(서브시스템은 안쪽 package 가 없다)
  const inner = (ref) => (wrap ? `${quote(root)}::${ref}` : ref);

  // 파일 경로가 정렬돼 있으므로 폴더 package 를 순서대로 열고 닫으면 된다
  const open = [];
  const indentOf = (depth) => "    ".repeat(depth + (wrap ? 2 : 1));
  const closeTo = (depth) => {
    while (open.length > depth) {
      open.pop();
      lines.push(`${indentOf(open.length)}}`);
    }
  };
  for (const block of drawnBlocks(structure)) {
    const dirs = block.folder ? block.folder.split("/") : [];
    let common = 0;
    while (common < open.length && common < dirs.length && open[common] === dirs[common]) common++;
    closeTo(common);
    for (let i = common; i < dirs.length; i++) {
      lines.push(`${indentOf(open.length)}package ${quote(dirs[i])} {`);
      open.push(dirs[i]);
    }
    const ind = indentOf(open.length);
    pushPart(lines, ind, block.name, attributes(`${ind}    `, block.id, "SWCI", "SystemElement"), count.get(`file:${block.path}`) || 0, block.summary);
  }
  closeTo(0);
  if (wrap) lines.push("    }");

  for (const ext of structure.externals) {
    const role = ext.kind === "host" ? "EnablingSystem" : "ExternalSystem";
    pushPart(lines, "    ", ext.name, attributes("        ", ext.id, "System", role), count.get(`external:${ext.name}`) || 0, ext.summary);
  }

  structure.interfaces.forEach((iface, i) => {
    const [a, b] = iface.ends;
    const ref = (end) => (end.startsWith("file:") ? inner(endRef(end, refs)) : endRef(end, refs));
    const pa = `${ref(a)}.${portOf.get(`${iface.id}\0${a}`)}`;
    const pb = `${ref(b)}.${portOf.get(`${iface.id}\0${b}`)}`;
    lines.push(`    interface ${i === 0 ? "Interface" : `Interface_${i}`} connect ${pa} to ${pb};`);
    for (const item of iface.items) {
      const [from, to] = item.from === a ? [pa, pb] : [pb, pa];
      // 2단계(AI)가 붙인 표시 이름이 있으면 그것을, 없으면 코드 이름을 그린다 — 코드 이름은 사이드카에 남는다
      lines.push(`    flow of ${quote(item.display || item.name)} from ${from} to ${to};`);
    }
  });

  // 의존 끝 — from 은 블록(폴더 단위면 폴더 블록) 또는 최상위 폴더 package, to 는 외부 블록 또는 폴더 블록(toKind 'block')
  for (const dep of structure.dependencies) {
    const from = inner(refs.get(dep.from) || qn(dep.from));
    const to = dep.toKind === "block" ? inner(refs.get(dep.to) || qn(dep.to)) : quote(dep.to);
    lines.push(`    dependency from ${quote(top)}::${from} to ${quote(top)}::${to};`);
  }

  lines.push("}");
  return `${lines.join("\n")}\n`;
}

// ── 관계도 칸(관계도 표현 규칙 1차, 2026-11-06) ─────────────────────────────────
// `.sysml` 은 평범한 SysML 로 둔다(의존 · 인터페이스+flow 그대로). 선의 종류 · 굵기 구간 · 빨강 · 라벨은
// 뷰 파일의 `representations[].presentation.relationDiagram` 으로만 나가고, 블록 에디터는 그 칸이 있는 뷰에서만 그 모양으로 그린다.
// 키 = 블록 에디터(LSP)가 붙이는 선 id 와 같은 꼴 `<출발 QN>->< 도착 QN>:<종류>`(뷰 접두 없음 — 웹뷰가 떼고 맞춘다).

// 블록 경로 → 따옴표 없는 QN 꼴(루트 패키지 포함). 파일 블록은 폴더::파일, 폴더 단위 블록은 'media'::'editor/mxgraph' 꼴.
function rawRefs(structure) {
  const root = structure.input.name;
  return new Map(drawnBlocks(structure).map((b) => [b.path, [codeRoot(structure), ...(wrapsInner(structure) ? [root] : []), ...(b.folder ? b.folder.split("/") : []), b.name].join("::")]));
}

// 그림 띠 순위(관계도 표현 규칙 예시 2 — 가로 띠 · 아래가 안쪽). 블록은 정책 파일 순위 그대로(1 = 가장 안쪽).
//   외부 블록은 순위가 없으니 배치 자리만 준다 — 우리 쪽이 쓰기만 하는 밖 패키지는 가장 안쪽 아래(0), 우리 쪽으로
//   건네거나 부르는(아이템을 보내는) 밖 블록(VS Code 호스트 등)은 가장 바깥 위(최대 + 1). 위반 판정에는 쓰지 않는다.
function bandRanks(structure, raw) {
  const ranks = structure.relationSummary.ranks;
  if (!ranks) return null;
  const top = codeRoot(structure);
  const out = Object.fromEntries(Object.entries(ranks).map(([p, n]) => [raw.get(p) || p, n]));
  const max = Math.max(0, ...Object.values(ranks));
  const sends = new Set(), used = new Set();
  for (const i of structure.interfaces) for (const it of i.items || []) {
    if (String(it.from).startsWith("external:")) sends.add(String(it.from).slice(9));
    if (String(it.to).startsWith("external:")) used.add(String(it.to).slice(9));
  }
  for (const d of structure.dependencies) if (d.toKind !== "block") used.add(d.to);
  for (const e of structure.externals) out[`${top}::${e.name}`] = sends.has(e.name) && !used.has(e.name) ? max + 1 : 0;
  return out;
}

// 구조층의 `relation` 이 달린 선마다 관계도 칸 항목을 만든다. 관계 규칙을 안 거친 구조층이면 null.
function relationDiagramOf(structure) {
  if (!structure.relationSummary) return null;
  const top = codeRoot(structure);
  const raw = rawRefs(structure);
  const rawEnd = (end) => (end.startsWith("file:") ? raw.get(end.slice(5)) : `${top}::${end.slice(9)}`);
  const { portOf } = assignPorts(structure.interfaces);
  const edges = {};
  const put = (id, rel) => { edges[id] = { kind: rel.kind, width: rel.width, bin: rel.bin, ...(rel.red ? { red: rel.red } : {}), label: rel.label }; };
  for (const iface of structure.interfaces) {
    if (!iface.relation) continue;
    const [a, b] = iface.ends;
    put(`${rawEnd(a)}::${portOf.get(`${iface.id}\0${a}`)}->${rawEnd(b)}::${portOf.get(`${iface.id}\0${b}`)}:interface`, iface.relation);
  }
  for (const dep of structure.dependencies) {
    if (!dep.relation) continue;
    const to = dep.toKind === "block" ? raw.get(dep.to) : `${top}::${dep.to}`;
    put(`${raw.get(dep.from)}->${to}:dependency`, dep.relation);
  }
  // 블록 줄 — 상자 이름 아래에 그린다(규칙 2 책임 · 규모, 규칙 7 「숨긴 선 N」). 책임 구절은 AI 보강(P4) 뒤에 앞줄로 온다.
  const blocks = {};
  for (const b of drawnBlocks(structure)) {
    const hidden = structure.relationSummary.hiddenBy[b.path] || 0;
    const size = Array.isArray(b.files) ? L(`파일 ${b.files.length}`, `${b.files.length} files`) : "";
    const tail = [size, hidden ? L(`숨긴 선 ${hidden}`, `${hidden} hidden lines`) : ""].filter(Boolean).join(" · ");
    const core = Array.isArray(b.coreConcepts) && b.coreConcepts.length ? L(`핵심 ${b.coreConcepts.join(", ")}`, `Key: ${b.coreConcepts.join(", ")}`) : "";
    const lines = [b.responsibility, core, tail].filter((t) => typeof t === "string" && t);
    if (lines.length) blocks[raw.get(b.path)] = { lines };
  }
  return {
    schema: "code-sv-relation-diagram-v0.1",
    view: L("이해", "comprehension"),
    // 출력 언어(--lang en, 2026-11-20) — 블록 에디터가 이 값을 읽어 범례 문구를 영어로 고른다. 한국어(기본)는 칸을 두지 않는다(기존 뷰 파일 그대로).
    ...(getLang() === "en" ? { lang: "en" } : {}),
    header: structure.relationSummary.header,
    hiddenBy: Object.fromEntries(Object.entries(structure.relationSummary.hiddenBy).map(([p, n]) => [raw.get(p) || p, n])),
    blocks,
    // 블록별 띠 순위(1 = 가장 안쪽, 정책 파일이 있을 때만 · 외부 블록은 bandRanks 주석) — 블록 에디터가 읽어 순위별 가로 띠로 놓는다
    //   (바깥 위 → 안쪽 아래, 계획서 §6.4 · 2026-11-06)
    ...(structure.relationSummary.ranks ? { ranks: bandRanks(structure, raw) } : {}),
    edges,
  };
}

// SV 블록 뷰용 `.selab` 텍스트를 리턴한다. sysmlRelPath 는 워크스페이스 루트 기준 경로.
// relationDiagram 이 있으면 표현의 presentation 에 싣는다(관계도 표현 규칙 — 없으면 종전과 같은 텍스트).
function renderSelab(name, sysmlRelPath, relationDiagram = null) {
  const view = {
    format: "selab",
    formatVersion: 1,
    name,
    editorType: "sysml-view",
    sourceScope: { roots: [sysmlRelPath], include: "closure" },
    scope: {},
    writePolicy: { defaultWriteTargetUri: sysmlRelPath },
    viewpoint: { profileFamily: "imm", mode: "SV" },
    representations: [{ id: "block-1", type: "block", presentation: relationDiagram ? { relationDiagram } : {} }],
    activeRepresentationId: "block-1",
  };
  return `${JSON.stringify(view, null, 2)}\n`;
}

module.exports = { renderSysml, renderSelab, relationDiagramOf, quote, blockRefs };
