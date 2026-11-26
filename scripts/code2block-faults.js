#!/usr/bin/env node
"use strict";

/*----------------------------------------------------------------------------+-
code2block-faults — 결함 주입 실험(RQ1): 정상 산출물에 정의된 결함을 하나씩 넣고 어느 검증 층이 잡는지 기록한다
-+----------------------------------------------------------------------------+-
- 사용(연구용 — 게이트 아님)
  * SELAB_EX_REPO=<EX 체크아웃> node <스킬>/source2block/scripts/code2block-faults.js --out <폴더> [--bases sample,collab] [--extractor regex]
  * 기준 산출물(base): sample = tests/fixtures/code2block/sample(파일 단위) · collab = EX packages/selab-collab(파일 단위)
- 층
  * L0 = 구조층 계약(lib/validate.js C1~C8) · L1 = rust-lsp 진단 오류(severity 1)·미수신 ·
    L2 = 편집기 호스트 변환(buildBlockModel)이 버린 관계(code2block-batch runL2) · L3 = 렌더 프로브 --strict 의 사라진 요소·관계
- 결함 두 갈래
  * 구조층 결함 — 구조층 JSON 을 고쳐 L0 를 돌리고 render 로 .sysml 을 다시 만든 뒤 L1~L3 도 돌린다(아래층까지 새는지 본다)
  * 텍스트 결함 — 정상 .sysml 을 직접 고쳐 L1~L3 만 돌린다(L0 는 구조층만 보므로 「해당 없음」)
- 판정: 층마다 기준 산출물보다 나빠졌으면 「잡음」(L1 오류 수 증가·미수신 · L2 버린 관계 증가·변환 예외 · L3 사라진 수 증가·페이지 오류).
  힌트(severity 4) 증가와 화면 블록 수 변화는 **참고 신호**로만 남긴다 — 어떤 층도 그것으로 실패시키지 않는다.
- 산출: <out>/faults.json · faults.md · <out>/<base>/<결함 ID>.sysml(주입한 텍스트)
- 원칙: 기대한 층이 못 잡은 결함을 감추지 않는다 — 표에 그대로 「안 잡힘」으로 남긴다.
-+----------------------------------------------------------------------------*/

const fs = require("fs");
const path = require("path");
const { convertFolder, validateStructure } = require("../lib");
const { renderSysml } = require("../lib/render");
const { prepareExtractor, DEFAULT_EXTRACTOR } = require("../lib/extractors");
const batch = require("./code2block-batch");

const SKILL = path.resolve(__dirname, "..");
// LC = 구조층 수 ↔ 언어 서버 그래프 수 대조(2026-11-16). 언어 서버 그래프만 보면 되므로 L1 과 L2 사이에 둔다.
const LAYERS = ["L0", "L1", "LC", "LS", "L2", "L3"]; // LS = 구조 동등(2026-11-17 후속)

function parseArgs(argv) {
  const a = { out: null, bases: ["sample", "collab"], extractor: DEFAULT_EXTRACTOR, set: "original" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") a.out = path.resolve(argv[++i]);
    else if (argv[i] === "--bases") a.bases = argv[++i].split(",").filter(Boolean);
    else if (argv[i] === "--extractor") a.extractor = argv[++i];
    else if (argv[i] === "--set") a.set = argv[++i]; // original(36건 재현) | same-count(수 그대로 결함) | unseen(보지 않은 결함 세트) | all
    else throw new Error(`알 수 없는 인자: ${argv[i]}`);
  }
  if (!a.out) throw new Error("--out <폴더> 가 필요하다");
  return a;
}

function baseDir(name) {
  if (name === "sample") return path.join(SKILL, "tests", "fixtures", "code2block", "sample");
  if (name === "collab") return batch.EX_ROOT ? path.join(batch.EX_ROOT, "packages", "selab-collab") : null;
  return path.resolve(name);
}

const clone = (x) => JSON.parse(JSON.stringify(x));

// ── 구조층 결함(L0 대상) — 구조층을 받아 고친 사본을 리턴한다 ──────────────────
const STRUCTURE_FAULTS = [
  {
    id: "S-C3", expected: "L0", check: "C3", desc: "인터페이스 끝이 없는 블록을 가리킨다(끝을 없는 파일로 바꾸고 아이템 방향도 따라 바꿈)",
    apply(s) {
      const f = s.interfaces[0];
      const old = f.ends[1];
      const ghost = "file:없는폴더/없는파일.js";
      f.ends[1] = ghost;
      for (const it of f.items) {
        if (it.from === old) it.from = ghost;
        if (it.to === old) it.to = ghost;
      }
      return s;
    },
  },
  {
    id: "S-C4", expected: "L0", check: "C4", desc: "아이템 출발이 그 인터페이스의 끝이 아닌 다른 블록",
    apply(s) {
      const f = s.interfaces[0];
      const other = s.blocks.map((b) => `file:${b.path}`).find((e) => !f.ends.includes(e));
      f.items[0].from = other || "external:다른 외부";
      return s;
    },
  },
  {
    id: "S-C7", expected: "L0", check: "C7", desc: "아이템 근거 줄이 파일 범위 밖(99999행)",
    apply(s) {
      const it = s.interfaces.flatMap((f) => f.items).find((x) => (x.evidence || []).length);
      it.evidence[0].line = 99999;
      return s;
    },
  },
  {
    id: "S-C5", expected: "L0", check: "C5", desc: "같은 (채널, 끝 쌍) 인터페이스를 한 번 더 넣는다(새 ID)",
    apply(s) {
      const dup = clone(s.interfaces[0]);
      dup.id = "SL-900";
      s.interfaces.push(dup);
      return s;
    },
  },
  {
    id: "S-C8", expected: "L0", check: "C8", desc: "선이 하나도 닿지 않는 외부 블록을 더한다",
    apply(s) {
      s.externals.push({ id: "SX-900", name: "고립 외부 블록", kind: "package" });
      return s;
    },
  },
  {
    id: "S-C2", expected: "L0", check: "C2", desc: "두 블록의 ID 를 같게 만든다(ID 중복)",
    apply(s) {
      s.blocks[1].id = s.blocks[0].id;
      return s;
    },
  },
];

// ── 텍스트 결함 — 정상 .sysml 텍스트와 닻(anchor)을 받아 고친 텍스트를 리턴한다 ──
// 닻: 첫 interface 줄 · 첫 flow 줄 · 그 끝점(블록 참조.포트)
function anchors(text) {
  const lines = text.split("\n");
  const ifaceAt = lines.findIndex((l) => /^ {4}interface \S+ connect .+ to .+;$/.test(l));
  const flowAt = lines.findIndex((l) => /^ {4}flow of .+ from .+ to .+;$/.test(l));
  if (ifaceAt < 0 || flowAt < 0) throw new Error("닻(interface · flow 줄)을 못 찾았다");
  const m = /^ {4}interface (\S+) connect (.+) to (.+);$/.exec(lines[ifaceAt]);
  const portRe = /^(.*)\.(Port(?:_\d+)?)$/;
  const [, aBlock, aPort] = portRe.exec(m[2]);
  const [, bBlock] = portRe.exec(m[3]);
  return { lines, ifaceAt, flowAt, a: m[2], b: m[3], aBlock, aPort, bBlock };
}

// 맨 끝 루트 패키지 닫는 괄호 바로 앞에 줄을 넣는다
function insertBeforeEnd(lines, extra) {
  const end = lines.lastIndexOf("}");
  return [...lines.slice(0, end), ...extra, ...lines.slice(end)].join("\n");
}

// 수는 그대로 두고 뜻만 바꾸는 결함(2026-11-17, LC 한계 시험) — LC 는 수만 맞대므로 이론상 못 잡는다.
// 기대 층을 LC 로 두어 「LC 가 잡는가」를 그대로 잰다(못 잡으면 LC 의 한계로 보고한다).
const SAME_COUNT_FAULTS = [
  {
    id: "T-S-endpoint-swap", expected: "LC", desc: "수 그대로 · 끝점 바꿈 — 첫 interface 의 한 끝(과 그 끝을 쓰는 flow)을 다른 interface 의 실제 블록 포트로 옮긴다",
    apply(t) {
      const x = anchors(t);
      const other = x.lines.map((l) => /^ {4}interface \S+ connect (.+) to (.+);$/.exec(l)).filter(Boolean)
        .flatMap((m) => [m[1], m[2]]).find((ref) => ref !== x.a && ref !== x.b && !ref.startsWith(`${x.aBlock}.`) && !ref.startsWith(`${x.bBlock}.`));
      if (!other) throw new Error("옮길 다른 블록 포트가 없다");
      return x.lines.map((l, i) => (i === x.ifaceAt || /^ {4}flow of /.test(l) ? l.split(x.a).join(other) : l)).join("\n");
    },
  },
  {
    id: "T-S-flow-reverse", expected: "LC", desc: "수 그대로 · 방향 뒤집음 — 첫 flow 의 from 과 to 를 바꾼다",
    apply(t) {
      const x = anchors(t);
      x.lines[x.flowAt] = x.lines[x.flowAt].replace(/^( {4}flow of .+ from )(.+) to (.+);$/, (m, head, a, b) => `${head}${b} to ${a};`);
      return x.lines.join("\n");
    },
  },
  {
    id: "T-S-item-rename", expected: "LC", desc: "수 그대로 · 이름 바꿈 — 첫 flow 의 아이템 이름 끝에 `_x` 를 붙인다",
    apply(t) {
      const x = anchors(t);
      x.lines[x.flowAt] = x.lines[x.flowAt].replace(/^( {4}flow of )'([^']+)'/, (m, head, n) => `${head}'${n}_x'`);
      return x.lines.join("\n");
    },
  },
];

// 보지 않은 결함 세트(2026-11-17, 심사 의견 반영) — LC·LS 를 만들 때 쓰지 않은 연산자를 원소 종류별로 **미리** 정한다.
// 연산자마다 처음·가운데·끝 세 위치에 넣는다(apply(t, k), k = 0·1·2). 적용할 자리가 없으면 「해당 없음」으로 건너뛴다.
// equivalent = 뜻이 바뀌지 않는 동등 변이 — 어느 층이든 잡으면 오탐으로 센다.
const PART_HEAD = /^(\s*)part '([^']+)' \{$/;
function partBlocks(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = PART_HEAD.exec(lines[i]);
    if (!m) continue;
    const start = i > 0 && lines[i - 1].trim() === "#Component" ? i - 1 : i;
    let end = i + 1;
    while (end < lines.length && lines[end] !== `${m[1]}}`) end++;
    const body = lines.slice(i + 1, end);
    out.push({ start, head: i, end, indent: m[1], name: m[2], ports: body.filter((l) => /^\s*port \S+ \{$/.test(l)).length });
  }
  return out;
}
const IFACE_RE = /^ {4}interface (\S+) connect (.+) to (.+);$/;
const FLOW_RE = /^ {4}flow of '([^']+)' from (.+) to (.+);$/;
const idxOf = (lines, re) => lines.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0);
function pick(arr, k) {
  if (!arr.length) throw new Error("해당 없음: 적용할 자리가 없다");
  const pos = [0, Math.floor((arr.length - 1) / 2), arr.length - 1];
  if (k > 0 && pos[k] === pos[k - 1]) throw new Error("해당 없음: 같은 자리(원소가 적다)");
  if (k > 1 && pos[k] === pos[0]) throw new Error("해당 없음: 같은 자리(원소가 적다)");
  return arr[pos[k]];
}
const blockOfRef = (ref) => ref.replace(/\.Port(?:_\d+)?$/, "");
const UNSEEN_FAULTS = [
  { id: "U-part-delete", expected: "LC", desc: "part 삭제 — 포트 없는(참조되지 않는) 블록을 지운다(없으면 아무 블록)",
    apply(t, k) { const L = t.split("\n"); const ps = partBlocks(L); const free = ps.filter((p) => p.ports === 0); const p = pick(free.length ? free : ps, k); return [...L.slice(0, p.start), ...L.slice(p.end + 1)].join("\n"); } },
  { id: "U-part-dup", expected: "LC", desc: "part 복제 — 블록을 같은 이름으로 한 번 더 넣는다",
    apply(t, k) { const L = t.split("\n"); const p = pick(partBlocks(L), k); const blk = L.slice(p.start, p.end + 1); return [...L.slice(0, p.end + 1), ...blk, ...L.slice(p.end + 1)].join("\n"); } },
  { id: "U-part-rename", expected: "LS", desc: "part 이름 바꿈 — 블록 이름과 그 참조를 모두 `_r` 를 붙인 이름으로(수는 그대로)",
    apply(t, k) { const L = t.split("\n"); const p = pick(partBlocks(L).filter((x) => x.ports > 0), k); return t.split(`'${p.name}'`).join(`'${p.name}_r'`); } },
  { id: "U-port-delete", expected: "L1", desc: "포트 삭제 — 연결이 쓰는 포트 선언을 지운다",
    apply(t, k) { const L = t.split("\n"); const at = L.map((l, i) => (/^\s*port \S+ \{$/.test(l) && L[i + 1] && L[i + 1].trim() === "}" ? i : -1)).filter((i) => i >= 0); const i = pick(at, k); return [...L.slice(0, i), ...L.slice(i + 2)].join("\n"); } },
  { id: "U-iface-delete", expected: "LC", desc: "interface 삭제 — interface 줄을 지운다(그 위의 flow 는 남김)",
    apply(t, k) { const L = t.split("\n"); const i = pick(idxOf(L, IFACE_RE), k); return [...L.slice(0, i), ...L.slice(i + 1)].join("\n"); } },
  { id: "U-iface-dup", expected: "LC", desc: "interface 복제 — 같은 끝 쌍의 interface 를 새 이름으로 한 번 더",
    apply(t, k) { const L = t.split("\n"); const i = pick(idxOf(L, IFACE_RE), k); const dup = L[i].replace(IFACE_RE, (m, n, a, b) => `    interface ${n}_dup connect ${a} to ${b};`); return [...L.slice(0, i + 1), dup, ...L.slice(i + 1)].join("\n"); } },
  { id: "U-iface-flip", expected: "-", equivalent: true, desc: "동등 변이 — interface 의 두 끝 순서를 바꾼다(방향 없는 연결이라 뜻은 같다)",
    apply(t, k) { const L = t.split("\n"); const i = pick(idxOf(L, IFACE_RE), k); L[i] = L[i].replace(IFACE_RE, (m, n, a, b) => `    interface ${n} connect ${b} to ${a};`); return L.join("\n"); } },
  { id: "U-flow-delete", expected: "LC", desc: "flow 삭제 — flow 줄을 지운다",
    apply(t, k) { const L = t.split("\n"); const i = pick(idxOf(L, FLOW_RE), k); return [...L.slice(0, i), ...L.slice(i + 1)].join("\n"); } },
  { id: "U-flow-dup", expected: "LC", desc: "flow 복제 — 같은 flow 줄을 한 번 더",
    apply(t, k) { const L = t.split("\n"); const i = pick(idxOf(L, FLOW_RE), k); return [...L.slice(0, i + 1), L[i], ...L.slice(i + 1)].join("\n"); } },
  { id: "U-flow-move", expected: "LS", desc: "flow 옮김 — flow 의 양 끝을 블록이 다른 interface 의 양 끝으로 바꾼다(수는 그대로)",
    apply(t, k) {
      const L = t.split("\n"); const i = pick(idxOf(L, FLOW_RE), k); const fm = FLOW_RE.exec(L[i]);
      const own = new Set([blockOfRef(fm[2]), blockOfRef(fm[3])]);
      const other = idxOf(L, IFACE_RE).map((j) => IFACE_RE.exec(L[j])).find((m) => !own.has(blockOfRef(m[2])) || !own.has(blockOfRef(m[3])));
      if (!other) throw new Error("해당 없음: 옮길 다른 interface 가 없다");
      L[i] = `    flow of '${fm[1]}' from ${other[2]} to ${other[3]};`; return L.join("\n");
    } },
  { id: "U-flow-comment", expected: "LC", desc: "flow 주석 처리 — 줄 앞에 `//` 를 붙인다",
    apply(t, k) { const L = t.split("\n"); const i = pick(idxOf(L, FLOW_RE), k); L[i] = L[i].replace(/^ {4}/, "    // "); return L.join("\n"); } },
  { id: "U-name-quote", expected: "L1", desc: "따옴표 깨짐 — flow 아이템 이름의 닫는 따옴표를 지운다",
    apply(t, k) { const L = t.split("\n"); const i = pick(idxOf(L, FLOW_RE), k); L[i] = L[i].replace(/^( {4}flow of '[^']+)' from /, "$1 from "); return L.join("\n"); } },
  { id: "U-doc-add", expected: "-", equivalent: true, desc: "동등 변이 — 블록 본문 첫 줄에 `doc /* 설명 */` 를 넣는다(구조는 그대로)",
    apply(t, k) { const L = t.split("\n"); const p = pick(partBlocks(L), k); return [...L.slice(0, p.head + 1), `${p.indent}    doc /* 결함 주입 실험용 설명 */`, ...L.slice(p.head + 1)].join("\n"); } },
];
const UNSEEN_INSTANCES = UNSEEN_FAULTS.flatMap((f) => [0, 1, 2].map((k) => ({ ...f, id: `${f.id}#${k + 1}`, apply: (t) => f.apply(t, k) })));

const TEXT_FAULTS = [
  {
    id: "T-L1-brace", expected: "L1", desc: "문법 오류 — 루트 패키지를 닫는 괄호 `}` 를 지운다",
    apply(t) {
      const { lines } = anchors(t);
      const end = lines.lastIndexOf("}");
      return [...lines.slice(0, end), ...lines.slice(end + 1)].join("\n");
    },
  },
  {
    id: "T-L1-semicolon", expected: "L1", desc: "문법 오류 — 첫 flow 문장 끝 `;` 를 지운다",
    apply(t) {
      const x = anchors(t);
      x.lines[x.flowAt] = x.lines[x.flowAt].replace(/;$/, "");
      return x.lines.join("\n");
    },
  },
  {
    id: "T-L1-undefined-type", expected: "L1", desc: "정의 안 된 이름 참조 — `part '미정의참조' : '없는정의';` 를 더한다",
    apply(t) {
      return insertBeforeEnd(anchors(t).lines, ["    part '미정의참조' : '없는정의';"]);
    },
  },
  {
    id: "T-L1-undefined-end", expected: "L1", desc: "정의 안 된 이름 참조 — 새 interface 의 한 끝을 없는 블록 `'없는블록'.Port` 로",
    apply(t) {
      const x = anchors(t);
      return insertBeforeEnd(x.lines, [`    interface Undef connect '없는블록'.Port to ${x.b};`]);
    },
  },
  {
    id: "T-L2-body-interface", expected: "L2", desc: "본문 있는 interface — 첫 interface 끝 `;` 를 본문 `{ doc … }` 로(편집기는 선이 아니라 블록으로 그림)",
    apply(t) {
      const x = anchors(t);
      x.lines[x.ifaceAt] = x.lines[x.ifaceAt].replace(/;$/, " {\n        doc /* 본문 있는 인터페이스 */\n    }");
      return x.lines.join("\n");
    },
  },
  {
    id: "T-L2-body-connection", expected: "L2", desc: "본문 있는 connection — 두 블록을 잇는 connection 을 본문 `{ }` 와 함께 더한다",
    apply(t) {
      const x = anchors(t);
      return insertBeforeEnd(x.lines, [`    connection BodyConn connect ${x.a} to ${x.b} {`, "        doc /* 본문 있는 연결 */", "    }"]);
    },
  },
  {
    id: "T-L2-succession", expected: "L2", desc: "편집기가 그리지 않는 관계 종류 — 두 블록 사이 `succession first A then B;`(BLOCK_EDGE_KINDS 에 succession 없음)",
    apply(t) {
      const x = anchors(t);
      return insertBeforeEnd(x.lines, [`    succession first ${x.aBlock} then ${x.bBlock};`]);
    },
  },
  {
    id: "T-L2-self-loop", expected: "L2", desc: "자기 자신을 잇는 interface — 같은 포트를 양 끝으로(buildBlockModel 이 sourceKey===targetKey 를 버림)",
    apply(t) {
      const x = anchors(t);
      return insertBeforeEnd(x.lines, [`    interface SelfLoop connect ${x.a} to ${x.a};`]);
    },
  },
  {
    id: "T-L2-attribute-end", expected: "L2", desc: "끝점이 블록·포트가 아닌 connection — 두 블록의 attribute `puid` 를 잇는다",
    apply(t) {
      const x = anchors(t);
      return insertBeforeEnd(x.lines, [`    connection AttrConn connect ${x.aBlock}.puid to ${x.bBlock}.puid;`]);
    },
  },
  {
    id: "T-L3-port-typo", expected: "L3", desc: "끝점 이름 오타 — 첫 flow 의 출발 포트 `.Port…` 를 `.Prot…` 로",
    apply(t) {
      const x = anchors(t);
      x.lines[x.flowAt] = x.lines[x.flowAt].replace(/ from (.+?)\.Port/, " from $1.Prot");
      return x.lines.join("\n");
    },
  },
  {
    id: "T-L3-block-typo", expected: "L3", desc: "끝점 이름 오타 — 첫 interface 의 한 끝 블록 이름에 글자를 더한다",
    apply(t) {
      const x = anchors(t);
      const typo = x.aBlock.replace(/'([^']+)'$/, "'$1x'");
      x.lines[x.ifaceAt] = x.lines[x.ifaceAt].replace(` connect ${x.a} `, ` connect ${typo}.${x.aPort} `);
      return x.lines.join("\n");
    },
  },
  {
    id: "T-L3-action-in-part", expected: "L3", desc: "블록 안 action — 첫 블록 본문에 `action '동작';` 을 넣는다(화면에서 조용히 사라지는 요소)",
    apply(t) {
      const x = anchors(t);
      const at = x.lines.findIndex((l) => /^\s+part '.+' \{$/.test(l));
      const ind = `${x.lines[at].match(/^\s*/)[0]}    `;
      return [...x.lines.slice(0, at + 1), `${ind}action '동작';`, ...x.lines.slice(at + 1)].join("\n");
    },
  },
];

// L1~L3 와 LC 를 돌려 수치를 리턴한다. expected = 이 .sysml 이 뜻한 구조층 수(batch.expectedCounts)
async function probeLayers(sysml, pngDir, binary, expected, relations, root) {
  const p = batch.runProbe(sysml, pngDir);
  const l2 = await batch.runL2(sysml, { binary, expected, relations, root });
  return {
    exitCode: p.exitCode,
    fatal: p.fatal || null,
    L1: { errors: p.L1.errors, warnings: p.L1.warnings, hints: p.L1.hints, unreceived: p.L1.unreceived, diagnostics: p.L1.diagnostics, messages: p.L1.messages.filter((m) => !/^\[힌트\].*Unresolved reference: '(puid|componentType|systemRole|ComponentTypeKind::\w+|SystemRoleKind::\w+)'$/.test(m)).slice(0, 3) },
    L2: { relations: l2.error ? null : l2.relations, dropped: l2.error ? null : l2.droppedRelations, droppedNodes: l2.error ? null : l2.droppedNodes, error: l2.error || null, examples: (l2.examples || []).slice(0, 3).map((e) => `${e.kind} ${short(e.source)} → ${short(e.target)} — ${e.reason}`) },
    LC: { pass: l2.counts ? l2.counts.pass : null, diffs: l2.counts ? l2.counts.diffs : [] },
    LS: { pass: l2.equivalence ? l2.equivalence.pass : null, missing: l2.equivalence ? l2.equivalence.missing : [], extra: l2.equivalence ? l2.equivalence.extra : [] },
    L3: { lost: p.lost, hidden: p.hiddenElements, lostRelations: p.lostRelations, screenBlocks: p.screenBlocks, edges: p.edges, pageErrors: p.pageErrors || [], details: p.lostDetails || [], references: p.references || [] },
  };
}

const short = (id) => String(id).split("::").slice(-2).join("::");

// 기준(base) 대비 층별로 잡았는가
function judge(base, r, l0) {
  const caught = {};
  caught.L0 = l0 ? !l0.pass : null;
  if (!r) return { caught, notes: [] };
  const notes = [];
  caught.L1 = r.L1.unreceived || (r.L1.errors || 0) > (base.L1.errors || 0);
  if (r.exitCode === 2) notes.push(`프로브 실행 불가(종료 2)${r.fatal ? `: ${r.fatal.slice(0, 120)}` : ""}`);
  caught.LC = base.LC.pass === true && r.LC.pass === false;
  caught.LS = base.LS.pass === true && r.LS.pass === false;
  caught.L2 = Boolean(r.L2.error) || (r.L2.dropped !== null && r.L2.dropped > (base.L2.dropped || 0));
  caught.L3 = (r.L3.lost !== null && r.L3.lost > (base.L3.lost || 0)) || r.L3.pageErrors.length > 0;
  if ((r.L1.hints || 0) > (base.L1.hints || 0)) notes.push(`힌트 +${r.L1.hints - base.L1.hints}`);
  if ((r.L1.warnings || 0) > (base.L1.warnings || 0)) notes.push(`경고 +${r.L1.warnings - base.L1.warnings}`);
  if (r.L3.screenBlocks !== null && base.L3.screenBlocks !== null && r.L3.screenBlocks !== base.L3.screenBlocks) notes.push(`화면 블록 ${base.L3.screenBlocks}→${r.L3.screenBlocks}`);
  if (r.L3.edges !== null && base.L3.edges !== null && r.L3.edges !== base.L3.edges) notes.push(`화면 엣지 ${base.L3.edges}→${r.L3.edges}`);
  if (r.L2.relations !== null && base.L2.relations !== null && r.L2.relations !== base.L2.relations) notes.push(`LSP 관계 ${base.L2.relations}→${r.L2.relations}`);
  // 프로브가 「손실 아님」으로 분류한 새 (참고) 줄 — 경로 접두가 달라도 같은 줄로 보게 공백만 맞춘다
  const baseRefs = new Set((base.L3.references || []).map((x) => x.replace(/\s+/g, " ")));
  const fresh = (r.L3.references || []).filter((x) => !baseRefs.has(x.replace(/\s+/g, " ")));
  if (fresh.length) notes.push(`프로브 새 ${fresh[0].slice(0, 160)}${fresh.length > 1 ? ` 외 ${fresh.length - 1}` : ""}`);
  return { caught, notes };
}

function message(l0, r, render) {
  const parts = [];
  if (l0 && !l0.pass) parts.push(`L0 ${l0.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.examples[0]}`).join(" / ")}`);
  if (render && render.error) parts.push(`render 예외: ${render.error}`);
  if (r) {
    if (r.L1.unreceived) parts.push("L1 진단 미수신");
    const err = r.L1.messages.filter((m) => m.startsWith("[오류]"));
    if (err.length) parts.push(`L1 ${err[0]}`);
    if (r.LS.pass === false) parts.push(`LS ${[...r.LS.missing.slice(0, 1).map((x) => `없음 ${x}`), ...r.LS.extra.slice(0, 1).map((x) => `더 있음 ${x}`)].join(" / ")}`);
    if (r.LC.pass === false) parts.push(`LC ${r.LC.diffs.map((d) => `${d.kind} ${d.expected}→${d.actual}`).join(", ")}`);
    if (r.L2.error) parts.push(`L2 ${r.L2.error}`);
    else if (r.L2.examples.length) parts.push(`L2 ${r.L2.examples[0]}`);
    if (r.L3.details.length) parts.push(`L3 ${r.L3.details[0]}`);
    if (r.L3.pageErrors.length) parts.push(`L3 ${r.L3.pageErrors[0]}`);
    if (r.fatal) parts.push(`프로브 ${r.fatal}`);
  }
  return parts.join(" · ") || "—";
}

async function runBase(name, options, binary) {
  const dir = baseDir(name);
  if (!dir || !fs.existsSync(dir)) throw new Error(`기준 입력 폴더 없음: ${name}`);
  const outDir = path.join(options.out, /[\/]/.test(name) ? path.basename(name) : name); // 경로로 준 기준은 폴더 이름만
  const work = path.join(outDir, "_convert");
  fs.mkdirSync(outDir, { recursive: true });
  const { structure, files } = convertFolder(dir, { outDir: work, viewDir: path.join(work, "view"), workspaceRoot: work, unit: "file", extractor: options.extractor });
  const cleanText = fs.readFileSync(files.sysml, "utf8");
  const cleanFile = path.join(outDir, "_base.sysml");
  fs.writeFileSync(cleanFile, cleanText, "utf8");
  const pngDir = path.join(outDir, "png");
  console.log(`[faults] ${name} 기준 산출물 …`);
  const baseL0 = validateStructure(structure, { inputDir: dir });
  const baseExpected = batch.expectedCounts(structure);
  const baseRelations = batch.expectedRelations(structure);
  const root = structure.input.name;
  const base = await probeLayers(cleanFile, pngDir, binary, baseExpected, baseRelations, root);
  const results = [];

  for (const f of options.set === "same-count" || options.set === "unseen" ? [] : STRUCTURE_FAULTS) {
    console.log(`[faults] ${name} ${f.id} …`);
    const s = f.apply(clone(structure));
    const l0 = validateStructure(s, { inputDir: dir });
    let render = { ok: true };
    let r = null;
    try {
      const text = renderSysml(s);
      const file = path.join(outDir, `${f.id}.sysml`);
      fs.writeFileSync(file, text, "utf8");
      r = await probeLayers(file, pngDir, binary, batch.expectedCounts(s), batch.expectedRelations(s), root);
    } catch (e) {
      render = { ok: false, error: e.message };
    }
    results.push(record(name, f, "구조층", base, l0, r, render));
  }
  const textFaults = options.set === "same-count" ? SAME_COUNT_FAULTS : options.set === "unseen" ? UNSEEN_INSTANCES : options.set === "all" ? [...TEXT_FAULTS, ...SAME_COUNT_FAULTS] : TEXT_FAULTS;
  const skipped = [];
  for (const f of textFaults) {
    let text;
    try {
      text = f.apply(cleanText);
    } catch (e) {
      if (!/^해당 없음/.test(e.message)) throw e;
      skipped.push({ id: f.id, reason: e.message });
      continue;
    }
    if (text === cleanText) { skipped.push({ id: f.id, reason: "해당 없음: 바뀐 것이 없다" }); continue; }
    console.log(`[faults] ${name} ${f.id} …`);
    const file = path.join(outDir, `${f.id}.sysml`);
    fs.writeFileSync(file, text, "utf8");
    const r = await probeLayers(file, pngDir, binary, baseExpected, baseRelations, root);
    const rec = record(name, f, "텍스트", base, null, r, null);
    if (f.equivalent) rec.equivalent = true;
    results.push(rec);
  }
  return { name, input: path.basename(dir), skipped, baseline: { L0: { pass: baseL0.pass, failed: baseL0.checks.filter((c) => !c.pass).map((c) => c.id) }, ...base }, results };
}

function record(baseName, f, group, base, l0, r, render) {
  const { caught, notes } = judge(base, r, l0);
  const caughtBy = LAYERS.filter((l) => caught[l]);
  return {
    base: baseName,
    id: f.id,
    group,
    description: f.desc,
    expected: f.expected,
    expectedCheck: f.check || null,
    caught,
    caughtBy,
    first: caughtBy[0] || "안 잡힘",
    expectedCaught: Boolean(caught[f.expected]) && (!f.check || (l0 && l0.checks.some((c) => c.id === f.check && !c.pass))),
    render,
    l0: l0 ? { pass: l0.pass, failed: l0.checks.filter((c) => !c.pass).map((c) => c.id) } : null,
    layers: r,
    notes,
    message: message(l0, r, render),
  };
}

function mark(v) {
  return v === null || v === undefined ? "해당 없음" : v ? "●" : "·";
}

function toMarkdown(report) {
  const out = ["# 결함 주입 실험(RQ1) — 어느 층이 잡는가", "", `- 생성: ${report.generatedAt} · 추출기 ${report.extractor} · 도구 커밋 ${report.tool.commit}${report.tool.dirty ? "(변경 있음)" : ""} · EX 커밋 ${report.ex.commit}`, `- rust-lsp: ${report.rustLsp.binary} · sha256 ${report.rustLsp.sha256} · 빌드 ${report.rustLsp.mtime}`, "- ● = 그 층이 잡음 · · = 못 잡음 · 해당 없음 = 그 층을 돌리지 않음(텍스트 결함의 L0 등). 판정은 기준 산출물 대비 악화.", ""];
  for (const b of report.bases) {
    out.push(`## 기준: ${b.name} (${b.input}, 파일 단위)`, "");
    out.push(`- 기준 산출물: L0 ${b.baseline.L0.pass ? "통과" : `실패 ${b.baseline.L0.failed.join(",")}`} · L1 오류 ${b.baseline.L1.errors}(힌트 ${b.baseline.L1.hints}) · LC ${b.baseline.LC.pass === true ? "일치" : b.baseline.LC.pass === false ? `어긋남 ${b.baseline.LC.diffs.map((d) => `${d.kind} ${d.expected}→${d.actual}`).join(",")}` : "해당 없음"} · L2 버린 관계 ${b.baseline.L2.dropped} · L3 사라진 요소 ${b.baseline.L3.lost} · 화면 블록 ${b.baseline.L3.screenBlocks} · 엣지 ${b.baseline.L3.edges}`, "");
    out.push("| 결함 | 갈래 | 기대 층 | L0 | L1 | LC | LS | L2 | L3 | 처음 잡은 층 | 기대 층이 잡음 | 메시지 요약 | 참고 신호 |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const r of b.results) {
      const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
      out.push(`| ${r.id} | ${r.group} | ${r.expected} | ${mark(r.caught.L0)} | ${mark(r.caught.L1)} | ${mark(r.caught.LC)} | ${mark(r.caught.LS)} | ${mark(r.caught.L2)} | ${mark(r.caught.L3)} | ${r.first} | ${r.expectedCaught ? "예" : "**아니오**"} | ${esc(r.message).slice(0, 260)} | ${esc(r.notes.join(", ") || "—")} |`);
    }
    const hit = b.results.filter((r) => r.expectedCaught).length;
    const none = b.results.filter((r) => r.caughtBy.length === 0).length;
    const lcOnly = b.results.filter((r) => r.caughtBy.length === 1 && r.caughtBy[0] === "LC").length;
    out.push("", `- 기대 층이 잡은 결함 ${hit}/${b.results.length} · 어느 층도 못 잡음 ${none} · LC 만 잡음 ${lcOnly}`, "");
  }
  out.push("## 결함 정의", "", "| 결함 | 기대 층 | 내용 |", "|---|---|---|");
  for (const f of [...STRUCTURE_FAULTS, ...TEXT_FAULTS, ...SAME_COUNT_FAULTS, ...UNSEEN_FAULTS]) out.push(`| ${f.id} | ${f.expected}${f.check ? ` (${f.check})` : ""} | ${f.desc} |`);
  return `${out.join("\n")}\n`;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`[faults] ${e.message}`);
    process.exit(2);
  }
  if (!batch.EX_ROOT) {
    console.error("[faults] EX 체크아웃이 필요하다 — SELAB_EX_REPO 로 알려 준다");
    process.exit(2);
  }
  await prepareExtractor(options.extractor);
  const binary = batch.rustLspBinary();
  if (!binary) {
    console.error("[faults] rust-lsp 바이너리를 못 찾았다");
    process.exit(2);
  }
  fs.mkdirSync(options.out, { recursive: true });
  const toolRoot = path.resolve(SKILL, "..", "..");
  const report = {
    schema: "code-sv-faults-v0.1",
    generatedAt: new Date().toISOString(),
    extractor: options.extractor,
    tool: { commit: batch.git(toolRoot, ["rev-parse", "HEAD"]), dirty: (batch.git(toolRoot, ["status", "--porcelain", "--", "skills/source2block"]) || "").length > 0 },
    ex: { commit: batch.git(batch.EX_ROOT, ["rev-parse", "HEAD"]) },
    rustLsp: { binary: path.relative(batch.EX_ROOT, binary).split(path.sep).join("/"), sha256: batch.sha256File(binary), mtime: fs.statSync(binary).mtime.toISOString() },
    node: process.version,
    bases: [],
  };
  for (const name of options.bases) report.bases.push(await runBase(name, options, binary));
  fs.writeFileSync(path.join(options.out, "faults.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  const md = toMarkdown(report);
  fs.writeFileSync(path.join(options.out, "faults.md"), md, "utf8");
  console.log(md);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[faults] ${e.stack || e.message}`);
    process.exit(1);
  });
}

module.exports = { STRUCTURE_FAULTS, TEXT_FAULTS, SAME_COUNT_FAULTS, UNSEEN_FAULTS, UNSEEN_INSTANCES, anchors, judge };
