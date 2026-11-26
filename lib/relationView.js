"use strict";

/*----------------------------------------------------------------------------+-
[code2block/relationView] 폴더 단위 구조층 → 서브시스템 관계도(관계도 표현 규칙 1차, 2026-11-06)
-+----------------------------------------------------------------------------+-
- 무엇: 폴더가 다른 폴더(또는 밖 패키지)를 가져다 쓰거나 명령을 부르면 호출 선, 메시지를 건네거나 이벤트를 구독하면
  메시지 선으로 보고, 선마다 폭 · 굵기 구간 · 순환 표시 · 라벨을 정해 `relation` 으로 단다.
  * 폭 = 경계를 넘어 쓰인 서로 다른 이름 수(규칙 5) — 의존은 가져다 쓴 이름(extractJs 가 뽑은 import·require 이름, 못 뽑은
    파일은 그 파일 하나) · 부른 전역 경로 · 밖 패키지 이름, 인터페이스는 오가는 이름 수. 가져다 쓰기 근거가 없으면 건수로 대신한다.
  * 인터페이스는 오가는 방향마다 나눈다(규칙 4 — `direction`). 명령도 같다 — 2026-11-09 실측: 사이드바와 블록 에디터가
    서로의 명령을 부르는 한 선(아이템 3개, 방향 둘)이 「명령은 한 방향 요청」 가정 때문에 하나로 남아 있었다.
  * 굵기 구간: 폭 1~5 → 1 · 6~15 → 2 · 16~30 → 3 · 31 이상 → 4(규칙 5, 절대값).
  * 순환: 폴더 사이 호출 선의 기본 순환마다 폭이 가장 좁은 선을 빨강(규칙 4). 계층 순위가 없으므로 순환만 빨강(규칙 12).
  * 숨김: 폭 2 이하이고 빨강이 아닌 선은 긋지 않고 기록(`sidecar.hiddenRelations`)과 블록별 숨긴 수로만 남긴다(규칙 7 —
    90일 기준은 git 이력을 읽는 P1 뒤).
  * 라벨: 「가장 많이 쓰인 이름 둘 외 N (폭)」 — 로직이 정한다(2026-11-09). AI 보강은 이를 사람 말로 바꾼다 —
    갈래 둘 이하인 선은 한 구절, 셋 이상인 넓은 선은 대표 용도 2~3개(relationEnrich.js).
- 뜻은 바꾸지 않는다: 의존은 의존, 인터페이스+flow 는 그대로 — 모양 정보는 뷰 파일(.selab) 관계도 칸으로만 나간다(render.js).
- 원칙: 입력 구조층은 바꾸지 않고 사본을 리턴한다 · 모든 목록 정렬(같은 입력이면 같은 출력).
- 설계: docs/work/source-code2block-relation-rules-plan-20261106.md §6.3
-+----------------------------------------------------------------------------*/

const { L } = require("./lang");
const HIDE_MAX_WIDTH = 2;
const CYCLE_MAX_LEN = 6;
const CYCLE_MAX_COUNT = 5000;

function byKey(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function widthBin(width) {
  return width <= 5 ? 1 : width <= 15 ? 2 : width <= 30 ? 3 : 4;
}

// 폴더 사이 호출 선의 기본 순환을 찾아, 순환마다 폭이 가장 좁은 선(같으면 키가 앞선 선)의 키를 모은다.
// skip(위반 선 키)에 든 선이 하나라도 낀 순환은 이미 그 선이 빨강이라 따로 고르지 않는다.
function cycleBreakers(callLines, skip = new Set()) {
  const out = new Map();
  for (const l of callLines) {
    if (!out.has(l.from)) out.set(l.from, []);
    out.get(l.from).push(l);
  }
  for (const list of out.values()) list.sort((a, b) => byKey(a.to, b.to));
  const nodes = [...out.keys()].sort(byKey);
  const red = new Set();
  let cycles = 0;
  let truncated = false;
  for (const start of nodes) {
    const stack = [];
    const onPath = new Set([start]);
    const walk = (cur) => {
      for (const l of out.get(cur) || []) {
        if (cycles >= CYCLE_MAX_COUNT) { truncated = true; return; }
        if (l.to === start) {
          const cycle = [...stack, l];
          cycles++;
          if (cycle.some((x) => skip.has(x.key))) continue;
          const min = cycle.reduce((a, b) => (b.width < a.width || (b.width === a.width && b.key < a.key) ? b : a));
          red.add(min.key);
        } else if (l.to > start && !onPath.has(l.to) && stack.length + 1 < CYCLE_MAX_LEN) {
          stack.push(l);
          onPath.add(l.to);
          walk(l.to);
          onPath.delete(l.to);
          stack.pop();
        }
      }
    };
    walk(start);
  }
  return { red, cycles, truncated };
}

// 의존 선이 경계를 넘어 쓰는 서로 다른 이름 — 가져다 쓴 파일의 이름(못 뽑았으면 그 파일 하나) · 부른 전역 경로 · 밖 패키지의 이름.
//   가져다 쓰기 근거(imports)가 없는 구조층(합성 시험 등)이면 null — 그때는 종전 건수(count)를 폭으로 쓴다.
function crossingSymbols(d) {
  if (!Array.isArray(d.imports)) return null;
  const s = new Set();
  for (const x of d.imports) {
    const names = Array.isArray(x.names) && x.names.length ? x.names : null;
    if (x.kind === "global") for (const n of x.names || []) s.add(`g:${n}`);
    else if (x.kind === "package") for (const n of names || ["*"]) s.add(`p:${n}`);
    else for (const n of names || ["*"]) s.add(`${x.to}#${n}`);
  }
  return s;
}

// 선 라벨 — 그 선이 실제로 쓰는 이름(2026-11-09). 같은 코드면 늘 같은 답이다.
//   * 라벨 = 가장 많이 쓰인 이름 둘 + 「외 N」 + (폭) — 예: 「showToast · _mxGraph 외 26 (36)」. AI 가 없어도 모든 선이 무엇을 쓰는지 말한다.
//   * 갈래 = 이름의 묶음 — 폴더 사이 파일 가져다 쓰기는 도착 파일마다, 전역 · 밖 패키지 이름 · 인터페이스 아이템은 이름의 첫 낱말마다
//     (`SELAB.Editor.showToast` → show · `collab:peerSelections` → collab). 갈래가 WIDE_MIN_BRANCHES(3) 이상인 「넓은 선」은
//     한 구절로 묶으면 뭉뚱그려지므로 `--enrich` 때 AI 가 대표 용도 2~3개를 한글로 쓴다(「모델 CRUD · 토스트 표시」 — relationEnrich.js).
//     갈래 수는 기록(`relation.branches`)에만 남고 그림엔 안 나온다.
//   * ~~갈래 셋 이상이면 「목적 섞임 (폭)」~~ — 같은 날 폐기. 그 라벨은 선이 무엇을 하는지 말하지 않았다(사용자 *「아무 가치가 없는 거잖아」*).
//     많이 엮였다는 신호는 굵기(폭)와 빨강(위반 · 순환)이 이미 맡는다.
//   * 가져다 쓰기 근거(imports)가 없는 구조층(합성 시험)은 이름을 모르므로 종전대로 「(폭)」.
const WIDE_MIN_BRANCHES = 3;
const NAME_MAX = 20;
const HEAD_STOP = new Set(["selab", "workbench", "action", "workspace", "window", "commands", "view", "extension", "editor", "get", "set", "is", "create", "on"]);
function nameHead(name) {
  const bare = String(name).replace(/^SELAB\.(Editor\.|MxGraph\.)?/, "");
  const parts = bare.split(/[:.\-_/\s]|(?=[A-Z][a-z])/).map((x) => x.toLowerCase()).filter(Boolean);
  return parts.find((x) => !HEAD_STOP.has(x)) || parts[0] || String(name);
}
function fileStem(p) {
  return String(p).slice(String(p).lastIndexOf("/") + 1).replace(/\.(m|c)?[jt]sx?$/, "");
}
// 그림에 쓰는 이름 — 점으로 이은 이름은 마지막 마디만(`SELAB.MxGraph.factory.applyElkWaypoints` → applyElkWaypoints ·
//   `workbench.action.closePanel` → closePanel), 길면 자른다. 세기는 원래 이름으로 한다(자른 이름끼리 겹쳐도 수가 줄지 않게).
function shownName(n) {
  const segs = String(n).split(".");
  const s = segs[segs.length - 1] || String(n);
  return s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1)}…` : s;
}
// uses = [{ head, name }] → 갈래 수 · 많이 쓰인 순 이름(같으면 앞 밑줄을 뺀 이름순)
function lineNamesOf(uses) {
  if (!uses.length) return null;
  const count = new Map();
  for (const u of uses) count.set(u.name, (count.get(u.name) || 0) + 1);
  const bare = (s) => s.replace(/^_+/, "").toLowerCase();
  const names = [...count.entries()].sort((a, b) => b[1] - a[1] || byKey(bare(a[0]), bare(b[0])) || byKey(a[0], b[0])).map(([k]) => k);
  return { branches: new Set(uses.map((u) => u.head)).size, names };
}
function dependencyNames(d) {
  if (!Array.isArray(d.imports)) return null;
  const uses = [];
  for (const x of d.imports) {
    const fileImport = x.kind === "import" && d.toKind === "block";
    const list = Array.isArray(x.names) && x.names.length ? x.names : [fileImport ? fileStem(x.to) : x.to || d.to];
    for (const n of list) uses.push({ head: fileImport ? fileStem(x.to) : nameHead(n), name: String(n) });
  }
  return lineNamesOf(uses);
}
function interfaceNames(i) {
  return lineNamesOf(i.items.map((x) => ({ head: nameHead(x.name), name: String(x.name) })));
}
function namesLabel(n, width) {
  const rest = n.names.length - 2;
  return `${n.names.slice(0, 2).map(shownName).join(" · ")}${rest > 0 ? L(` 외 ${rest}`, ` +${rest}`) : ""} (${width})`;
}

// 메시지 · 이벤트 인터페이스를 오가는 방향마다 나눈다(규칙 4 — 비동기는 건네는 쪽 → 받는 쪽). 한 방향뿐이면 그대로.
function splitByDirection(iface) {
  const groups = new Map();
  for (const it of iface.items) {
    const k = `${it.from}\0${it.to}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  if (groups.size < 2) return [iface];
  return [...groups.entries()].sort((a, b) => byKey(a[0], b[0])).map(([k, items]) => {
    const [from, to] = k.split("\0");
    return { ...iface, items, direction: `${from}->${to}` };
  });
}

// 선 종류(2026-11-09 사용자 지시 — 「import 해 오는 건 의존 선 · SysML 문법 그대로 두고 그리는 것만」).
//   `.sysml` 은 그대로다 — 가져다 쓰기는 의존, 명령·메시지·이벤트는 인터페이스. 종류는 관계도 칸에만 실려 모양(색·점선)과
//   엣지 숨김 판의 종류를 가른다. 종전엔 의존과 명령을 「호출(call)」, 메시지와 이벤트를 「메시지(msg)」 둘로만 갈랐다.
//   ● 의존 — 폴더가 다른 폴더 파일을 가져다 쓰면 `import`, 그 폴더가 정의한 전역만 부르면 `global`, 밖 패키지를 가져다 쓰면 `package`.
//     같은 두 폴더 사이 의존은 선 하나다(같은 SysML 종류 선을 둘 그으면 겹친다) — 파일 가져다 쓰기가 하나라도 있으면 `import` 로 친다.
//   ● 인터페이스 — 명령을 부르면 `command`, 메시지를 건네면 `msg`, VS Code 가 알려 주는 일을 구독하면 `event`.
const INTERFACE_KIND_BY_CHANNEL = { "VS Code 명령": "command", "웹뷰 메시지": "msg", "VS Code 이벤트": "event" };
function dependencyKindOf(d) {
  if (d.toKind !== "block") return "package";
  if (!Array.isArray(d.imports) || d.imports.length === 0) return "import";
  return d.imports.some((x) => x.kind !== "global") ? "import" : "global";
}
const RELATION_KIND_ORDER = ["import", "global", "package", "command", "msg", "event"];

// 정책 파일의 계층 순위(규칙 12) — layers 는 안쪽부터 바깥쪽으로 나열한 폴더 목록들. 블록 경로 → 순위(1 = 가장 안쪽).
//   목록에 없는 블록 · 밖 블록은 순위가 없어 위반 판정에서 빠진다. 형식이 틀리면 예외(정책을 조용히 버리지 않는다).
function rankMapOf(policy) {
  if (!policy) return null;
  if (!Array.isArray(policy.layers) || policy.layers.some((l) => !Array.isArray(l))) throw new Error("정책 파일 layers 는 폴더 목록의 목록이어야 한다");
  const rank = new Map();
  policy.layers.forEach((layer, i) => {
    for (const p of layer) {
      if (typeof p !== "string") throw new Error("정책 파일 layers 항목은 폴더 경로 문자열이어야 한다");
      if (rank.has(p)) throw new Error(`정책 파일에 같은 폴더가 두 번 있다: ${p}`);
      rank.set(p, i + 1);
    }
  });
  return rank;
}

// 폴더 단위 구조층(문턱 없이 모은 것)에 관계도 규칙을 적용한 사본을 리턴한다. policy 가 있으면 계층 순위로 위반을 판정한다.
function applyRelationRules(structure, policy = null) {
  if (structure.unit !== "folder") throw new Error("폴더 단위 구조층(coarsenStructure 결과)에만 쓴다");
  const rank = rankMapOf(policy);
  const deps = structure.dependencies.map((d) => {
    const symbols = crossingSymbols(d);
    return {
      type: "dependency",
      src: d,
      kind: dependencyKindOf(d),
      from: `B:${d.from}`,
      to: d.toKind === "block" ? `B:${d.to}` : `X:${d.to}`,
      width: symbols ? symbols.size : d.count,
      names: dependencyNames(d),
      key: `dependency\0${d.from}\0${d.toKind}\0${d.to}`,
    };
  });
  const ifaces = structure.interfaces.flatMap(splitByDirection).map((i) => ({
    type: "interface",
    src: i,
    kind: INTERFACE_KIND_BY_CHANNEL[i.channel] || "msg",
    width: i.items.length,
    names: interfaceNames(i),
    key: `interface\0${i.channel}\0${i.ends.join("\0")}\0${i.direction || ""}`,
  }));
  const blockCalls = deps.filter((l) => l.to.startsWith("B:") && l.from !== l.to);
  // 위반(규칙 12) — 안쪽 순위가 바깥쪽 순위를 가져다 쓰는 의존. 순위 없는 블록이 끼면 판정하지 않는다.
  const rankOf = (k) => (rank && k.startsWith("B:") ? rank.get(k.slice(2)) : undefined);
  const violation = new Set(blockCalls.filter((l) => {
    const a = rankOf(l.from);
    const b = rankOf(l.to);
    return a !== undefined && b !== undefined && a < b;
  }).map((l) => l.key));
  // 순환(규칙 4) — 위반 선이 이미 끼어 있는 순환은 그 선이 끊을 곳이다. 위반이 없는 순환(같은 순위끼리 · 순위 미선언)만 가장 좁은 선을 빨강으로.
  const { red, cycles, truncated } = cycleBreakers(blockCalls, violation);

  const all = [...deps, ...ifaces].map((l) => {
    const r = violation.has(l.key) ? "violation" : red.has(l.key) ? "cycle" : "";
    const n = l.names;
    const wide = !!n && n.branches >= WIDE_MIN_BRANCHES;
    const label = n ? namesLabel(n, l.width) : `(${l.width})`;
    return {
      ...l,
      relation: { kind: l.kind, width: l.width, bin: widthBin(l.width), red: r, label, ...(n ? { branches: n.branches } : {}), ...(wide ? { wide: true } : {}) },
      hidden: !r && l.width <= HIDE_MAX_WIDTH,
    };
  });
  const shown = all.filter((l) => !l.hidden);
  const hidden = all.filter((l) => l.hidden);

  const endsOf = (l) => (l.type === "dependency"
    ? [l.src.from, l.src.toKind === "block" ? l.src.to : `external:${l.src.to}`]
    : l.src.ends.map((e) => (e.startsWith("file:") ? e.slice(5) : e)));
  const hiddenBy = {};
  for (const l of hidden) {
    for (const e of endsOf(l)) if (!e.startsWith("external:")) hiddenBy[e] = (hiddenBy[e] || 0) + 1;
  }
  const usedExternal = new Set();
  for (const l of shown) {
    if (l.type === "dependency" && l.src.toKind !== "block") usedExternal.add(l.src.to);
    if (l.type === "interface") for (const e of l.src.ends) if (e.startsWith("external:")) usedExternal.add(e.slice(9));
  }
  const withRel = (l) => ({ ...l.src, relation: l.relation });
  const interfaces = shown.filter((l) => l.type === "interface").map(withRel).map((x, k) => ({ ...x, id: `SL-${String(k + 1).padStart(3, "0")}` }));
  const dependencies = shown.filter((l) => l.type === "dependency").map(withRel);
  const counts = {
    shown: shown.length,
    hidden: hidden.length,
    red: shown.filter((l) => l.relation.red).length,
    violation: shown.filter((l) => l.relation.red === "violation").length,
    cycleRed: shown.filter((l) => l.relation.red === "cycle").length,
    byKind: Object.fromEntries(RELATION_KIND_ORDER.map((k) => [k, shown.filter((l) => l.kind === k).length])),
    wide: shown.filter((l) => l.relation.wide).length,
    cycles,
  };
  const unranked = rank ? structure.blocks.filter((b) => !rank.has(b.path)).map((b) => b.path) : [];
  const header = [
    L("이해 뷰", "Comprehension view"),
    L("폴더 단위", "folder unit"),
    L(`블록 ${structure.blocks.length}개`, `${structure.blocks.length} blocks`),
    rank
      ? L(`순위 선언(${policy.layers.length}층) · 위반 ${counts.violation} · 순환 ${counts.cycleRed}${unranked.length ? ` · 순위 없음 ${unranked.length}` : ""}`,
          `ranks declared (${policy.layers.length} layers) · violations ${counts.violation} · cycles ${counts.cycleRed}${unranked.length ? ` · unranked ${unranked.length}` : ""}`)
      : L("순위 미선언(순환만 빨강)", "ranks not declared (cycles only in red)"),
    L("라벨 목적 미보강", "labels not enriched"),
    L("폭 = 경계를 넘어 쓰인 서로 다른 이름 수", "width = number of distinct names used across the boundary"),
  ].join(" · ");

  return {
    ...structure,
    unit: "subsystem",
    interfaces,
    dependencies,
    externals: structure.externals.filter((e) => usedExternal.has(e.name)).map((e, i) => ({ ...e, id: `SX-${String(i + 1).padStart(3, "0")}` })),
    relationSummary: {
      header, counts, hiddenBy, cycleSearchTruncated: truncated,
      // 블록별 순위(1 = 가장 안쪽) — 순위별 층 배치 검토(계획서) · 그림 칸에 실린다. 순위 미선언이면 없음.
      ...(rank ? { ranks: Object.fromEntries(structure.blocks.filter((b) => rank.has(b.path)).map((b) => [b.path, rank.get(b.path)])), unranked } : {}),
    },
    sidecar: {
      ...(structure.sidecar || {}),
      hiddenRelations: hidden.map((l) => ({ type: l.type, kind: l.kind, from: l.from, to: l.to, width: l.width })),
    },
  };
}

module.exports = { applyRelationRules, widthBin, HIDE_MAX_WIDTH, WIDE_MIN_BRANCHES, nameHead, INTERFACE_KIND_BY_CHANNEL };
