"use strict";

const { L } = require("./lang");
const path = require("path").posix;

/*----------------------------------------------------------------------------+-
[code2block/coarsen] 구조층(파일 단위) → 폴더 단위 개요 구조층
-+----------------------------------------------------------------------------+-
- 왜(2026-11-03 사용자 지시 「깔끔하게 구조를 보이게 하면서 너무 자잘한 연결은 안 보이게」)
  * 파일 단위로 그리면 블록 에디터 패키지가 블록 141 개인데 선이 닿는 것은 19 개였다 — 구조가 빈 상자에 묻힌다.
  * 선 36 개 중 23 개가 아이템 1 개짜리였다 — 굵은 줄기(웹뷰 ↔ 패널 메시지 23 종)와 한 번 부르는 명령이 같은 무게로 보였다.
- 규칙
  * 블록 = 파일이 든 폴더 하나. 최상위 폴더는 package 로 남기고 그 아래 폴더는 그 안 part 로 편다
    (중첩 part 로 두면 부모 ↔ 자손 선이 되어 블록 에디터가 못 그린다 — 계획서 §4.2 제약).
  * 최상위 폴더에 바로 든 파일은 「<폴더> 직속」 part — package 와 같은 이름의 part('src'::'src')를 두면
    블록 에디터가 'src'::'panel'.Port 를 'src'::'src' 포트로 잘못 잡았다(2026-11-03 렌더 프로브 실측).
  * 인터페이스 = (채널, 끝 폴더 쌍)마다 하나로 모으고 아이템은 (이름, 보내는 쪽)으로 겹침을 없앤다. 같은 폴더 안 교환은 사라진다.
  * 의존 = 파일 사이 상대 import · 전역 이름 공간 사용(globalRefs)을 파일 쌍 하나 = 한 건으로 폴더 사이로 모은 것
    + 폴더 밖 패키지 의존(파일 단위 원본에서 다시 모음).
  * 문턱: 아이템이 minItems 개 미만인 인터페이스 · minImports 건 미만인 의존은 그리지 않고
    사이드카 hiddenInterfaces · hiddenDependencies 에 그대로 남긴다(지우지 않는다). 선이 하나도 안 남는 외부 블록은 뺀다.
    ⚠️ 문턱 기본값은 블록 에디터 패키지에 맞춘 값이다 — 다른 코드에 그대로 맞는다는 근거는 없다(역할 기준 규칙은 후속, 계획서 §5.8).
- 원칙: 입력 구조층은 바꾸지 않는다 · 모든 목록 정렬(같은 입력이면 같은 출력).
-+----------------------------------------------------------------------------*/

const DEFAULTS = { minItems: 2, minImports: 3 };

function byKey(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function pad(n) {
  return String(n).padStart(3, "0");
}

function folderOf(p) {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function baseName(p) {
  return p.slice(p.lastIndexOf("/") + 1);
}

// 폴더 경로 → { folder: 담을 package 경로, name: part 이름 }
function placement(folder, rootName) {
  if (!folder) return { folder: "", name: L(`${rootName} 직속`, `${rootName} (root)`) };
  const slash = folder.indexOf("/");
  return slash < 0 ? { folder, name: L(`${folder} 직속`, `${folder} (root)`) } : { folder: folder.slice(0, slash), name: folder.slice(slash + 1) };
}

// 상대 import 를 입력 폴더 안 파일 경로로 푼다. 못 풀면 null(별칭 import 등).
// TypeScript ESM(NodeNext)은 `./a.js` 라고 적고 `a.ts` 를 가리킨다 — 적힌 이름에 맞는 파일이 없을 때만 확장자를 TS 쪽으로 바꿔 본다
// (같은 이름의 .js 가 실제로 있으면 그 파일이 먼저다).
const TS_FOR_JS = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };
function resolveImport(from, spec, files) {
  if (!spec.startsWith(".")) return null;
  const base = path.normalize(path.join(path.dirname(from), spec));
  for (const c of [base, `${base}.js`, `${base}.ts`, `${base}.mjs`, `${base}.cjs`, `${base}/index.js`, `${base}/index.ts`]) {
    if (files.has(c)) return c;
  }
  const ext = path.extname(base);
  for (const t of TS_FOR_JS[ext] || []) {
    const c = base.slice(0, -ext.length) + t;
    if (files.has(c)) return c;
  }
  return null;
}

// 파일 단위 관계를 모은다 — 내부 import(풀린 것) · 전역 사용(파일 쌍 하나 = 한 건) · 바깥 의존 · 못 푼 import.
function fileRelations(structure) {
  const side = structure.sidecar || {};
  const files = new Set(structure.blocks.map((b) => b.path));
  const imports = [];
  const unresolved = [];
  for (const imp of side.internalImports || []) {
    const to = resolveImport(imp.from, imp.spec, files);
    if (to) imports.push({ from: imp.from, to, line: imp.line, kind: "import", ...(imp.names ? { names: imp.names } : {}) });
    else unresolved.push(imp);
  }
  const globals = new Map();
  for (const g of side.globalRefs || []) {
    const key = `${g.from}\0${g.to}`;
    if (!globals.has(key)) globals.set(key, { from: g.from, to: g.to, line: g.line, kind: "global", names: [] });
    globals.get(key).names.push(g.name);
  }
  return { files, imports, globals: [...globals.values()], external: side.fileDependencies || [], unresolved };
}

// 파일 단위 구조층을 폴더 단위 개요 구조층으로 바꿔 리턴한다.
function coarsenStructure(structure, options = {}) {
  const minItems = options.minItems ?? DEFAULTS.minItems;
  const minImports = options.minImports ?? DEFAULTS.minImports;
  const rootName = structure.input.name;
  const rel = fileRelations(structure);

  // ── 블록: 폴더마다 하나
  const members = new Map();
  for (const f of [...rel.files].sort(byKey)) {
    const g = folderOf(f);
    if (!members.has(g)) members.set(g, []);
    members.get(g).push(f);
  }
  const blocks = [...members]
    .map(([g, fs]) => ({ path: g, ...placement(g, rootName), files: fs }))
    .sort((a, b) => byKey(`${a.folder}\0${a.name}`, `${b.folder}\0${b.name}`))
    .map((b, i) => ({
      id: `SC-${pad(i + 1)}`,
      path: b.path,
      name: b.name,
      folder: b.folder,
      unit: "folder",
      files: b.files,
      summary: L(`파일 ${b.files.length}개 — ${b.files.map(baseName).join(", ")}`, `${b.files.length} files — ${b.files.map(baseName).join(", ")}`),
    }));
  const toFolderEnd = (end) => (end.startsWith("file:") ? `file:${folderOf(end.slice(5))}` : end);

  // ── 인터페이스: (채널, 끝 폴더 쌍)마다 하나
  const merged = new Map();
  for (const iface of structure.interfaces) {
    const ends = iface.ends.map(toFolderEnd).sort(byKey);
    if (ends[0] === ends[1]) continue; // 같은 폴더 안 교환은 개요에서 사라진다
    const key = `${iface.channel}\0${ends[0]}\0${ends[1]}`;
    if (!merged.has(key)) merged.set(key, { channel: iface.channel, ends, items: new Map(), sources: [] });
    const m = merged.get(key);
    m.sources.push(iface.id);
    for (const item of iface.items) {
      const from = toFolderEnd(item.from);
      const k = `${item.name}\0${from}`;
      if (!m.items.has(k)) m.items.set(k, { name: item.name, ...(item.display ? { display: item.display } : {}), from, to: toFolderEnd(item.to), evidence: [] });
      m.items.get(k).evidence.push(...(item.evidence || []));
    }
  }
  const allInterfaces = [...merged.values()]
    .map((m) => ({
      channel: m.channel,
      ends: m.ends,
      sources: m.sources.sort(byKey),
      items: [...m.items.values()].sort((a, b) => byKey(`${a.name}\0${a.from}`, `${b.name}\0${b.from}`)),
    }))
    .sort((a, b) => byKey(`${a.ends.join("\0")}\0${a.channel}`, `${b.ends.join("\0")}\0${b.channel}`));
  const shownInterfaces = allInterfaces.filter((i) => i.items.length >= minItems).map((i, k) => ({ id: `SL-${pad(k + 1)}`, ...i }));
  const hiddenInterfaces = allInterfaces.filter((i) => i.items.length < minItems);

  // ── 의존: 폴더 사이 내부 import · 전역 사용 + 폴더 밖 패키지
  const deps = new Map();
  const addDep = (from, to, toKind, imp) => {
    const key = `${from}\0${toKind}\0${to}`;
    if (!deps.has(key)) deps.set(key, { from, to, toKind, imports: [] });
    deps.get(key).imports.push(imp);
  };
  for (const r of [...rel.imports, ...rel.globals]) {
    const a = folderOf(r.from);
    const b = folderOf(r.to);
    if (a !== b) addDep(a, b, "block", r);
  }
  for (const x of rel.external) addDep(folderOf(x.from), x.to, "external", { from: x.from, line: x.line, kind: "package", ...(x.names ? { names: x.names } : {}) });
  const allDeps = [...deps.values()]
    .map((x) => ({ ...x, imports: x.imports.sort((p, q) => byKey(`${p.from}\0${p.line}`, `${q.from}\0${q.line}`)) }))
    .sort((a, b) => byKey(`${a.from}\0${a.toKind}\0${a.to}`, `${b.from}\0${b.toKind}\0${b.to}`));
  const asDep = (x) => ({ from: x.from, to: x.to, toKind: x.toKind, count: x.imports.length, imports: x.imports });
  const shownDeps = allDeps.filter((x) => x.imports.length >= minImports);
  const hiddenDeps = allDeps.filter((x) => x.imports.length < minImports);

  // ── 외부 블록: 남은 선이 닿는 것만
  const usedExternal = new Set();
  for (const i of shownInterfaces) for (const e of i.ends) if (e.startsWith("external:")) usedExternal.add(e.slice(9));
  for (const x of shownDeps) if (x.toKind === "external") usedExternal.add(x.to);
  const externals = structure.externals.filter((e) => usedExternal.has(e.name)).map((e, i) => ({ ...e, id: `SX-${pad(i + 1)}` }));

  return {
    ...structure,
    unit: "folder",
    thresholds: { minItems, minImports },
    blocks,
    externals,
    interfaces: shownInterfaces,
    dependencies: shownDeps.map(asDep),
    sidecar: {
      ...(structure.sidecar || {}),
      hiddenInterfaces,
      hiddenDependencies: hiddenDeps.map(asDep),
      hiddenExternals: structure.externals.filter((e) => !usedExternal.has(e.name)).map((e) => e.name),
      unresolvedInternalImports: rel.unresolved,
    },
  };
}

module.exports = { coarsenStructure, resolveImport, DEFAULTS };
