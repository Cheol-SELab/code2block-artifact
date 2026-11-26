"use strict";

const { L } = require("./lang");
const fs = require("fs");
const path = require("path");
const { builtinModules } = require("module");
const { collectSources } = require("./collect");
const { resolveExtractor } = require("./extractors");
const { findRepoRoot, listWorkspacePackages, readAliasPrefixes } = require("./workspace");

/*----------------------------------------------------------------------------+-
[code2block/structure] 구조층 — 블록 · 외부 블록 · 인터페이스 · 의존을 결정적으로
-+----------------------------------------------------------------------------+-
- 선을 긋는 규칙(계획서 §4.2 결정 M2)
  * 프로세스 경계를 넘는 교환(웹뷰 메시지) · 외부 체계와의 교환(VS Code 명령·이벤트)
    → 인터페이스 + 아이템
  * 입력 폴더 밖 워크스페이스 패키지에 대한 import → 의존
  * 파일 사이 import · 전역 이름 공간 사용(globalRefs) · 폴더 안 명령 호출 · npm 라이브러리 → 그리지 않고 사이드카에만
- 원칙
  * 모든 목록을 정렬한다 — 같은 입력이면 같은 출력이다(결정 D12 의 구조층).
  * 짝을 못 찾은 교환은 지어내지 않고 사이드카에 「짝 없음」으로 남긴다(2단계 AI 의 입력).
  * 구문 오류로 덜 뽑혔을 수 있는 파일은 사이드카 parseIssues 에 남긴다(추출기가 오류를 셀 때만 — 조용히 버리지 않는다).
-+----------------------------------------------------------------------------*/

// VS Code 확장 전용 값(호스트 블록 이름 · 채널 이름 · 내장 명령 · 뷰 자동 명령 · 매니페스트 명령)은 통신 방식 묶음에서 읽는다
// (계획서 §4.0 P6 · 결정 D16, lib/profiles/vscode-extension.js). 이 파일은 통신 방식에 중립인 짝짓기 · 관계도만 맡는다.
const PROFILE = require("./profiles").active();
const HOST_BLOCK = PROFILE.hostBlock;
// 범위 밖 명령의 상대 — 다른 패키지·IDE 본체 등 입력 패키지 밖(누구인지 확인하지 않는다, 2026-11-17)
const OUTSIDE_BLOCK = L("바깥(확인 안 함)", "Outside (unverified)");
const STRUCTURE_SCHEMA = "code-sv-structure-v0.1";
const CHANNEL = PROFILE.channels;

const BUILTINS = new Set(builtinModules);
const isHostCommand = PROFILE.isHostCommand;
const viewCommandsOf = PROFILE.viewCommandsOf;

function byKey(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function packageNameOf(spec) {
  return spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
}

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function pad(n) {
  return String(n).padStart(3, "0");
}

// 다른 워크스페이스 패키지의 명령 등록·호출 위치를 모아 리턴한다.
// 제공자 근거의 우선순위: ①문자열로 registerCommand ②package.json 선언 ③상수로 등록 ④언어 서버 명령 목록.
// 앞 근거가 정한 제공자는 뒤 근거가 덮지 않는다.
// 사실 캐시 — 같은 실행 안에서 같은 파일(경로·수정 시각·크기)을 같은 추출기로 다시 파싱하지 않는다(2026-11-16, 속도).
// 파일이 바뀌면 키가 달라져 다시 뽑는다. 결과(사실)는 캐시 여부와 무관하게 같다.
const FACT_CACHE = new Map();
function cachedFacts(extractor, abs, rel) {
  let st;
  try {
    st = fs.statSync(abs);
  } catch {
    return extractor.extractFacts(readText(abs), rel);
  }
  const key = `${extractor.info.name}\0${abs}\0${st.mtimeMs}\0${st.size}`;
  if (!FACT_CACHE.has(key)) FACT_CACHE.set(key, extractor.extractFacts(readText(abs), rel));
  return FACT_CACHE.get(key);
}
// 다른 파일 상수로 등록한 명령(commandRefs — tree-sitter 규칙)을 가져온 파일의 exportedCommandIds 로 푼다. 한 단계만 따라간다.
// 등록 사실에 더한 사본을 돌려준다(캐시된 사실은 건드리지 않는다). 못 풀면 그대로.
const MODULE_SUFFIXES = ["", ".ts", ".tsx", ".js", ".mjs", ".cjs", "/index.ts", "/index.js"];
function withCommandRefs(extractor, baseDir, rel, facts) {
  if (!facts.commandRefs || !facts.commandRefs.length) return facts;
  const added = [];
  for (const r of facts.commandRefs) {
    const fromAbs = path.resolve(baseDir, path.dirname(rel), r.source);
    const stem = fromAbs.replace(/\.[mc]?js$/, "");
    const target = [...MODULE_SUFFIXES.map((x) => fromAbs + x), ...MODULE_SUFFIXES.slice(1).map((x) => stem + x)].find((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
    if (!target) continue;
    const t = cachedFacts(extractor, target, path.relative(baseDir, target).split(path.sep).join("/"));
    const hit = (t.exportedCommandIds || []).find((x) => x.name === r.name);
    if (hit && NAME_OK.test(hit.value)) added.push({ value: hit.value, line: r.line });
  }
  return added.length ? { ...facts, commandsRegistered: [...facts.commandsRegistered, ...added] } : facts;
}
const NAME_OK = /^[\w@$:./-]+$/;

// 다른 패키지 명령 훑기에서 명령 사실이 나올 수 있는 파일인지 — 아래 낱말이 본문에 없으면 등록·호출·상수 후보가 모두 빈다(추출기 둘 다).
const COMMAND_WORDS = PROFILE.commandWords;
const SCAN_TEXT_HAS_COMMAND = new Map();

function scanWorkspaceCommands(packages, selfDir, extractor) {
  const registeredBy = new Map();
  const executedBy = new Map();
  const later = [[], [], []]; // ②③④ 근거 — ①을 다 모은 뒤에 채운다
  for (const [name, dir] of packages) {
    if (path.resolve(dir) === selfDir) continue;
    for (const rel of collectSources(dir).files) {
      const abs = path.join(dir, rel);
      const key = `${extractor.info.name}\0${abs}`;
      // 명령 낱말이 없는 파일은 파싱하지 않는다 — 결과는 같고, tree-sitter 로 저장소 전체를 훑는 시간이 크게 준다
      if (!SCAN_TEXT_HAS_COMMAND.has(key)) SCAN_TEXT_HAS_COMMAND.set(key, COMMAND_WORDS.test(readText(abs)));
      if (!SCAN_TEXT_HAS_COMMAND.get(key)) continue;
      const facts = withCommandRefs(extractor, dir, rel, cachedFacts(extractor, abs, rel));
      for (const c of facts.commandsRegistered) if (!registeredBy.has(c.value)) registeredBy.set(c.value, name);
      for (const c of facts.commandConstants) later[1].push([c.value, name]);
      for (const c of facts.commandsExecuted) {
        if (!executedBy.has(c.value)) executedBy.set(c.value, new Set());
        executedBy.get(c.value).add(name);
      }
    }
    for (const c of PROFILE.manifestCommands(dir)) later[0].push([c, name]);
    for (const c of viewCommandsOf(dir)) later[0].push([c, name]);
    for (const c of PROFILE.serverCommands(dir)) later[2].push([c, name]);
  }
  for (const list of later) for (const [command, name] of list) if (!registeredBy.has(command)) registeredBy.set(command, name);
  return { registeredBy, executedBy };
}

// ── 웹뷰 주인(2026-11-16, 공개 예제 외부 검증) ──
// 한 패키지에 웹뷰가 여럿이고 메시지 이름이 겹치면(두 편집기가 모두 'update') 이름만으로는 어느 호스트와 어느 웹뷰가
// 주고받는지 가를 수 없다. 구조 근거로 좁힌다:
//   웹뷰 스크립트 W 의 주인 = 본문에 W 의 파일 이름(예: 'catScratch.js')을 적은 호스트 쪽 파일(asWebviewUri·joinPath 의 관례).
//   W 의 묶음 = W 와 W 에서 상대 import 로 닿는 웹뷰 쪽 파일. 호스트 H 의 웹뷰 = H 와 H 가 import 로 닿는 호스트 파일이 주인인 묶음
//   (조상까지 넓히면 큰 패키지에서 엉뚱한 웹뷰가 섞인다 — block-editor 실측).
//   같은 이름의 상대가 여럿이고 그 가운데 근거가 맞는(yes) 상대가 있을 때만, 근거가 다른 웹뷰를 가리키는(no) 상대를 뺀다.
//   근거가 없으면(unknown) 예전처럼 이름으로 긋는다(사이드카 ownershipSkipped 에 뺀 짝을 남긴다).
function webviewOwnership(blocks, absInput, sideOf, hasSides) {
  if (!hasSides) return () => true;
  const { resolveImport } = require("./coarsen");
  const files = new Set(blocks.map((b) => b.path));
  const isWeb = (p) => sideOf(p) === "webview";
  const edges = new Map(blocks.map((b) => [b.path, new Set()]));
  for (const b of blocks) {
    for (const imp of b.facts.imports) {
      if (!imp.value.startsWith(".")) continue;
      const to = resolveImport(b.path, imp.value, files);
      if (to && to !== b.path) edges.get(b.path).add(to);
    }
  }
  const reach = (start, keep) => {
    const out = new Set([start]);
    const stack = [start];
    while (stack.length) {
      for (const n of edges.get(stack.pop()) || []) if (keep(n) && !out.has(n)) out.add(n), stack.push(n);
    }
    return out;
  };
  // 이름이 다른 웹뷰 파일과 겹치면(index.js 둘) 주인 근거로 쓰지 않는다
  const webFiles = blocks.map((b) => b.path).filter(isWeb);
  const baseCount = new Map();
  for (const w of webFiles) baseCount.set(w.split("/").pop(), (baseCount.get(w.split("/").pop()) || 0) + 1);
  const hostFiles = blocks.map((b) => b.path).filter((x) => !isWeb(x));
  const linksOf = new Map(); // 호스트 파일 → 이름을 적은 웹뷰 파일
  for (const h of hostFiles) {
    let text = "";
    try {
      text = fs.readFileSync(path.join(absInput, h), "utf8");
    } catch {
      continue;
    }
    // 따옴표·슬래시로 둘러싸인 파일 이름 — 'media', 'catScratch.js' · "./media/main.js"
    const quoted = (base) => ["'", '"', "`", "/"].some((l) => ["'", '"', "`"].some((r) => text.includes(`${l}${base}${r}`)));
    const linked = webFiles.filter((w) => baseCount.get(w.split("/").pop()) === 1 && quoted(w.split("/").pop()));
    if (linked.length) linksOf.set(h, linked);
  }
  if (!linksOf.size) return () => true;
  // 한 파일이 이름을 함께 적은 스크립트는 한 페이지(한 HTML 에 여러 <script>)로 본다 — 주인을 공유하는 진입 파일을 한 묶음으로 합친다
  // (sidebarWebviewViewProvider 가 webview.js · folderExplorerView.js · sidebarFilterView.js 를 한 페이지에 싣는다, 2026-11-16 실측).
  const parent = new Map();
  const find = (x) => {
    while (parent.get(x) !== x) x = parent.get(x);
    return x;
  };
  for (const list of linksOf.values()) {
    for (const w of list) if (!parent.has(w)) parent.set(w, w);
    for (const w of list.slice(1)) parent.set(find(w), find(list[0]));
  }
  const pageOf = new Map(); // 대표 → 묶음
  for (const w of parent.keys()) {
    const root = find(w);
    if (!pageOf.has(root)) pageOf.set(root, new Set());
    for (const x of reach(w, isWeb)) pageOf.get(root).add(x);
  }
  const groupOf = new Map([...parent.keys()].map((w) => [w, pageOf.get(find(w))])); // 웹뷰 진입 파일 → 묶음
  const claimed = new Set([...groupOf.values()].flatMap((g) => [...g]));
  const reachVia = (start, map) => {
    const out = new Set([start]);
    const stack = [start];
    while (stack.length) for (const n of map.get(stack.pop()) || []) if (!isWeb(n) && !out.has(n)) out.add(n), stack.push(n);
    return out;
  };
  const cache = new Map();
  const panelsOf = (h) => {
    if (!cache.has(h)) {
      // 자기와 자기가 import 로 닿는 호스트 파일만 — 조상까지 넓히면 큰 패키지에서 엉뚱한 웹뷰가 섞인다(2026-11-16 block-editor 실측)
      const near = reachVia(h, edges);
      const web = new Set();
      for (const n of near) for (const w of linksOf.get(n) || []) for (const x of groupOf.get(w)) web.add(x);
      cache.set(h, web);
    }
    return cache.get(h);
  };
  // "yes" = 근거가 이 짝을 지지 · "no" = 근거가 다른 웹뷰를 가리킴 · "unknown" = 한쪽 근거 없음
  return (a, b) => {
    const [h, w] = isWeb(a) ? [b, a] : [a, b];
    if (!claimed.has(w)) return "unknown";
    const web = panelsOf(h);
    if (web.size === 0) return "unknown";
    return web.has(w) ? "yes" : "no";
  };
}

// 입력 폴더의 구조층을 만들어 리턴한다.
// options.repoRoot: 저장소 루트(생략하면 위로 찾는다, null 이면 워크스페이스 없음)
// options.scanWorkspace: true 일 때만 다른 패키지의 명령을 훑는다(2026-11-17 범위 원칙 — 기본은 입력 패키지 하나만 분석).
//   끄면(기본) 패키지 안에서 등록하지 않았고 VS Code 호스트 명령도 아닌 명령은 「바깥(확인 안 함)」 블록으로 긋는다 — 누가 받는지 따라가지 않는다.
// options.extractor: 사실 추출기 이름(tree-sitter 기본 · regex) — 입력 폴더와 다른 패키지 훑기에 같은 추출기를 쓴다(extractors.js)
function buildStructure(inputDir, options = {}) {
  const extractor = resolveExtractor(options.extractor);
  const { extractFacts } = extractor;
  const absInput = path.resolve(inputDir);
  const repoRoot = options.repoRoot === undefined ? findRepoRoot(absInput) : options.repoRoot;
  const packages = listWorkspacePackages(repoRoot);
  const selfEntry = [...packages.entries()].find(([, dir]) => path.resolve(dir) === absInput);
  let selfName = selfEntry ? selfEntry[0] : null;
  if (!selfName) {
    try {
      selfName = JSON.parse(readText(path.join(absInput, "package.json")) || "{}").name || null;
    } catch {
      selfName = null;
    }
  }
  const aliases = readAliasPrefixes(absInput);
  const { files, folders, excluded: collectExcluded } = collectSources(absInput);

  const blocks = files.map((rel, i) => {
    const facts = withCommandRefs(extractor, absInput, rel, cachedFacts(extractor, path.join(absInput, rel), rel));
    const slash = rel.lastIndexOf("/");
    return {
      id: `SC-${pad(i + 1)}`,
      path: rel,
      name: rel.slice(slash + 1),
      folder: slash < 0 ? "" : rel.slice(0, slash),
      description: facts.description,
      facts,
    };
  });
  const blockByPath = new Map(blocks.map((b) => [b.path, b]));

  const externals = new Map();
  const useExternal = (name, kind) => {
    if (!externals.has(name)) externals.set(name, { name, kind });
    return name;
  };

  const side = {
    internalImports: [],
    ownershipSkipped: [], // 웹뷰 주인 근거로 긋지 않은 이름 짝(webviewOwnership)
    libraries: new Map(),
    platform: new Set(),
    internalCommands: [],
    unresolvedCommands: [],
    unpairedSends: [],
    unpairedReceives: [],
  };

  // ── 의존: 입력 폴더 밖 워크스페이스 패키지에 대한 import 만 선으로
  const dependencies = new Map();
  for (const b of blocks) {
    for (const imp of b.facts.imports) {
      const spec = imp.value;
      const pkg = packageNameOf(spec);
      // tsconfig paths 별칭이라도 이름이 다른 워크스페이스 패키지(그 하위 경로 포함 — `selab-metamodel-manager/client`)면
      // 그 패키지를 가리키는 것이라 밖 패키지 의존이다(폴더 안 별칭으로 보면 밖 패키지 선이 빠진다)
      const otherPackage = pkg !== selfName && packages.has(pkg);
      const internal = spec.startsWith(".") || spec.startsWith("/")
        || (!otherPackage && aliases.some((p) => spec.startsWith(p))) || pkg === selfName;
      if (internal) {
        side.internalImports.push({ from: b.path, spec, line: imp.line, ...(imp.names ? { names: imp.names } : {}) });
      } else if (spec.startsWith("node:") || BUILTINS.has(pkg)) {
        side.platform.add(pkg);
      } else if (PROFILE.hostImports.has(spec)) {
        // 호스트와 주고받는 것은 명령·이벤트 인터페이스로 그린다
      } else if (packages.has(pkg)) {
        // ★2026-11-02 — 선은 **최상위 폴더 → 외부 블록**으로 모은다(파일 → 외부는 사이드카 fileDependencies).
        //   파일마다 그으면 선 47개가 전부 컨테이너 경계를 넘어 같은 외부 블록으로 몰려 배치가 무너졌다(블록 에디터 첫 렌더 실측).
        //   입력 폴더 바로 아래 파일은 폴더가 없으니 파일에서 긋는다.
        const from = b.folder ? b.folder.split("/")[0] : b.path;
        const key = `${from}\0${pkg}`;
        if (!dependencies.has(key)) {
          dependencies.set(key, { from, fromKind: b.folder ? "folder" : "file", to: useExternal(pkg, "workspace-package"), files: [] });
        }
        const dep = dependencies.get(key);
        if (!dep.files.some((f) => f.path === b.path)) dep.files.push({ path: b.path, line: imp.line, ...(imp.names ? { names: imp.names } : {}) });
      } else {
        if (!side.libraries.has(pkg)) side.libraries.set(pkg, new Set());
        side.libraries.get(pkg).add(b.path);
      }
    }
  }

  // 확장 쪽 ↔ 웹뷰 쪽 — 최상위 폴더 단위로 정한다(그 폴더에 'vscode' 를 import 하는 파일이 있으면 확장 쪽).
  const hostTops = new Set(blocks.filter((b) => b.facts.imports.some((i) => PROFILE.hostImports.has(i.value))).map((b) => b.path.split("/")[0]));
  // 'vscode' import 가 하나도 없으면 쪽을 가를 근거가 없다 — 메시지 짝짓기는 파일마다 다른 쪽으로 본다.
  // 경로 안 폴더 이름이 쪽을 말하면 그것이 앞선다 — 같은 최상위 폴더 안에 host/·webview/ 를 나눠 둔 경우(onboarding/host ↔ onboarding/webview, 2026-11-16).
  const segmentSide = (p) => {
    const dirs = p.split("/").slice(0, -1);
    if (dirs.some((d) => PROFILE.sideFolders.webview.includes(d))) return "webview";
    if (dirs.some((d) => PROFILE.sideFolders.host.includes(d))) return "host";
    return null;
  };
  const sideOf = (p) => segmentSide(p) || (hostTops.size === 0 ? p : hostTops.has(p.split("/")[0]) ? "host" : "webview");
  const crossesSide = (a, b) => hostTops.size > 0 && sideOf(a) !== sideOf(b);

  // ── 전역 이름 공간 사용(2026-11-03): 경로를 한 파일만 정의하면 그 파일이 주인이다.
  //   사용 경로의 가장 긴 앞부분 중 주인이 있는 것을 찾아 「사용 파일 → 주인 파일」로 잇는다(같은 경로를 여러 파일이 정의하면
  //   `ns.MxGraph = ns.MxGraph || {}` 같은 묶음 초기화라 주인으로 보지 않는다). 같은 프로세스 안 관계라 선이 아니라 사이드카다
  //   (결정 M2 — 폴더 단위 개요에서는 import 와 같이 폴더 사이 의존으로 모인다).
  //   확장 쪽 파일이 HTML 문자열에 심는 전역(HtmlGenerator 의 window.SELAB.Editor.i18n = …)을 웹뷰가 읽는 것은
  //   같은 프로세스 의존이 아니라 경계를 넘는 주입이다 — globalRefs 에 넣지 않고 injectedGlobals 에 따로 남긴다(실측 23건).
  const definers = new Map();
  for (const b of blocks) {
    for (const d of b.facts.globalDefines) {
      if (!definers.has(d.value)) definers.set(d.value, new Set());
      definers.get(d.value).add(b.path);
    }
  }
  const ownerOf = new Map([...definers].filter(([, s]) => s.size === 1).map(([p, s]) => [p, [...s][0]]));
  const globalRefs = [];
  const injectedGlobals = [];
  for (const b of blocks) {
    const seen = new Set();
    for (const u of b.facts.globalUses) {
      const segs = u.value.split(".");
      for (let n = segs.length; n > 1; n--) {
        const p = segs.slice(0, n).join(".");
        const owner = ownerOf.get(p);
        if (!owner) continue;
        if (owner !== b.path && !seen.has(p)) {
          seen.add(p);
          (crossesSide(b.path, owner) ? injectedGlobals : globalRefs).push({ from: b.path, to: owner, name: p, line: u.line });
        }
        break;
      }
    }
  }
  const byRef = (a, b) => byKey(`${a.from}\0${a.to}\0${a.name}`, `${b.from}\0${b.to}\0${b.name}`);
  globalRefs.sort(byRef);
  injectedGlobals.sort(byRef);

  // ── 인터페이스: (채널, 끝 쌍)마다 하나, 아이템은 방향과 근거를 단다
  const interfaces = new Map();
  const fileEnd = (p) => `file:${p}`;
  const extEnd = (n) => `external:${n}`;
  const addExchange = (from, to, channel, item, evidence) => {
    const ends = [from, to].sort(byKey);
    const key = `${channel}\0${ends[0]}\0${ends[1]}`;
    if (!interfaces.has(key)) interfaces.set(key, { channel, ends, items: new Map() });
    const items = interfaces.get(key).items;
    const itemKey = `${item}\0${from}`;
    if (!items.has(itemKey)) items.set(itemKey, { name: item, from, to, evidence: [] });
    items.get(itemKey).evidence.push(evidence);
  };

  // 웹뷰 메시지 — 보내는 파일과 받는 파일을 메시지 타입 문자열로 짝짓는다.
  // 확장 쪽 ↔ 웹뷰 쪽 사이에서만 짝짓는다(같은 쪽끼리 같은 문자열은 프로세스 경계를 넘는 교환이 아니다 —
  // 웹뷰 안 switch 의 case 'add' 가 다른 웹뷰 파일의 보내기와 짝지어지던 것을 막는다, 2026-11-03).
  // 쪽(sideOf)은 위 전역 이름 공간 절에서 정했다.
  const senders = new Map();
  const receivers = new Map();
  const push = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  // 문자열에 심은 웹뷰 스크립트(facts.embeddedWebview — tree-sitter 추출기만 낸다, P4 2026-11-16)는 담은 파일이 어느 쪽이든 웹뷰 쪽이다.
  const EMBEDDED = "webview";
  for (const b of blocks) {
    for (const s of b.facts.sends) push(senders, s.value, { path: b.path, line: s.line });
    for (const r of b.facts.receives) push(receivers, r.value, { path: b.path, line: r.line, context: b.facts.receivesMessages });
    const em = b.facts.embeddedWebview;
    if (!em) continue;
    for (const s of em.sends) push(senders, s.value, { path: b.path, line: s.line, side: EMBEDDED });
    for (const r of em.receives) push(receivers, r.value, { path: b.path, line: r.line, context: em.receivesMessages, side: EMBEDDED });
  }
  const sideOfEnd = (e) => e.side || sideOf(e.path);
  const owns = webviewOwnership(blocks, absInput, sideOf, hostTops.size > 0);
  for (const type of [...senders.keys()].sort(byKey)) {
    const recv = receivers.get(type) || [];
    let paired = false;
    for (const s of senders.get(type)) {
      // 같은 파일끼리는 긋지 않는다(심은 스크립트와 그 파일 사이도 — 블록 하나의 자기 고리가 된다)
      const cands = recv.filter((r) => r.path !== s.path && sideOfEnd(r) !== sideOfEnd(s));
      // 이름이 같은 상대가 여럿이고 그 가운데 주인 근거가 맞는 상대가 있을 때만, 근거가 다른 웹뷰를 가리키는 상대를 뺀다
      const rel = (r) => (s.side || r.side ? "unknown" : owns(s.path, r.path));
      const ambiguous = cands.some((r) => rel(r) === "yes");
      for (const r of cands) {
        if (ambiguous && rel(r) === "no") {
          side.ownershipSkipped.push({ type, from: s.path, to: r.path, line: s.line });
          continue;
        }
        paired = true;
        addExchange(fileEnd(s.path), fileEnd(r.path), CHANNEL.message, type, { path: s.path, line: s.line });
      }
    }
    if (!paired) for (const s of senders.get(type)) side.unpairedSends.push({ type, path: s.path, line: s.line });
  }
  for (const type of [...receivers.keys()].sort(byKey)) {
    if (senders.has(type)) continue;
    for (const r of receivers.get(type)) if (r.context) side.unpairedReceives.push({ type, path: r.path, line: r.line });
  }

  // VS Code 명령 — 폴더 안끼리는 같은 프로세스라 사이드카, 밖의 상대는 외부 블록과의 인터페이스
  const scanOn = options.scanWorkspace === true;
  const scan = scanOn
    ? scanWorkspaceCommands(packages, absInput, extractor)
    : { registeredBy: new Map(), executedBy: new Map() };
  const registeredHere = new Map();
  const selfViewCommands = new Set(viewCommandsOf(absInput));
  for (const b of blocks) {
    for (const c of b.facts.commandsRegistered) if (!registeredHere.has(c.value)) registeredHere.set(c.value, { path: b.path, line: c.line });
  }
  for (const b of blocks) {
    for (const c of b.facts.commandsExecuted) {
      const evidence = { path: b.path, line: c.line };
      const here = registeredHere.get(c.value);
      const provider = scan.registeredBy.get(c.value);
      if (here) {
        side.internalCommands.push({ command: c.value, from: b.path, to: here.path, line: c.line });
      } else if (selfViewCommands.has(c.value)) {
        side.internalCommands.push({ command: c.value, from: b.path, to: "package.json", line: c.line });
      } else if (provider && provider !== selfName) {
        addExchange(fileEnd(b.path), extEnd(useExternal(provider, "workspace-package")), CHANNEL.command, c.value, evidence);
      } else if (isHostCommand(c.value)) {
        addExchange(fileEnd(b.path), extEnd(useExternal(HOST_BLOCK, "host")), CHANNEL.command, c.value, evidence);
      } else if (!scanOn) {
        addExchange(fileEnd(b.path), extEnd(useExternal(OUTSIDE_BLOCK, "outside")), CHANNEL.command, c.value, evidence);
      } else {
        side.unresolvedCommands.push({ command: c.value, path: b.path, line: c.line });
      }
    }
  }
  for (const [command, at] of [...registeredHere.entries()].sort((a, b) => byKey(a[0], b[0]))) {
    for (const caller of [...(scan.executedBy.get(command) || [])].sort(byKey)) {
      if (caller === selfName) continue;
      addExchange(extEnd(useExternal(caller, "workspace-package")), fileEnd(at.path), CHANNEL.command, command, { path: at.path, line: at.line });
    }
  }

  // VS Code 호스트 이벤트 — 호스트 → 구독하는 파일
  for (const b of blocks) {
    for (const e of b.facts.hostEvents) {
      addExchange(extEnd(useExternal(HOST_BLOCK, "host")), fileEnd(b.path), CHANNEL.event, e.value, { path: b.path, line: e.line });
    }
  }

  // ── 구문 오류(2026-11-16): 추출기가 파일마다 구문 오류 노드 수(facts.syntaxErrors)를 내면 오류가 있는 파일만 사이드카 parseIssues 에 남긴다.
  //   오류가 난 자리의 사실은 빠졌을 수 있다 — 조용히 버리지 않는다. 칸을 내지 않는 추출기(regex)는 키 자체를 만들지 않는다(출력 불변).
  const reportsSyntax = blocks.some((b) => typeof b.facts.syntaxErrors === "number");
  const parseIssues = reportsSyntax
    ? blocks.filter((b) => b.facts.syntaxErrors > 0).map((b) => ({ path: b.path, syntaxErrors: b.facts.syntaxErrors })).sort((a, b) => byKey(a.path, b.path))
    : null;

  const externalList = [...externals.values()]
    .sort((a, b) => byKey(a.name, b.name))
    .map((e, i) => ({ id: `SX-${pad(i + 1)}`, ...e }));
  const interfaceList = [...interfaces.values()]
    .sort((a, b) => byKey(`${a.ends.join("\0")}\0${a.channel}`, `${b.ends.join("\0")}\0${b.channel}`))
    .map((iface, i) => ({
      id: `SL-${pad(i + 1)}`,
      channel: iface.channel,
      ends: iface.ends,
      items: [...iface.items.values()].sort((a, b) => byKey(`${a.name}\0${a.from}`, `${b.name}\0${b.from}`)),
    }));

  return {
    schema: STRUCTURE_SCHEMA,
    input: {
      name: path.basename(absInput),
      path: repoRoot ? path.relative(repoRoot, absInput).split(path.sep).join("/") : path.basename(absInput),
      package: selfName,
    },
    // 어떤 추출기(·판)로 뽑은 사실인지 — 비교 실험·재현용
    extractor: extractor.info,
    folders,
    blocks: blocks.map((b) => ({
      id: b.id,
      path: b.path,
      name: b.name,
      folder: b.folder,
      description: b.description,
      // 기능 층(SV-4)으로 갈 때의 재료 — 결정 D4
      exports: {
        commands: b.facts.commandsRegistered.map((c) => c.value).sort(byKey),
        messagesHandled: [...new Set(b.facts.receives.map((r) => r.value))].sort(byKey),
      },
    })),
    externals: externalList,
    interfaces: interfaceList,
    dependencies: [...dependencies.values()]
      .map((d) => ({ ...d, files: d.files.sort((a, b) => byKey(a.path, b.path)) }))
      .sort((a, b) => byKey(`${a.from}\0${a.to}`, `${b.from}\0${b.to}`)),
    sidecar: {
      // 수집 단계에서 뺀 것 — 사유별 파일 수와 뺀 폴더(안의 소스 파일 수). 범위 정의로 빼더라도 몇 개가 왜 빠졌는지 남긴다(2026-11-16)
      collectExcluded,
      // 파일 단위 의존 원본 — 그림에는 폴더 단위로만 나간다
      fileDependencies: [...dependencies.values()]
        .flatMap((d) => d.files.map((f) => ({ from: f.path, to: d.to, line: f.line, ...(f.names ? { names: f.names } : {}) })))
        .sort((a, b) => byKey(`${a.from}\0${a.to}`, `${b.from}\0${b.to}`)),
      internalImports: side.internalImports,
      ...(side.ownershipSkipped.length ? { ownershipSkipped: side.ownershipSkipped } : {}),
      // 전역 이름 공간 사용(사용 파일 → 경로를 정의한 파일) — import 없이 서로 부르는 웹뷰 스크립트의 관계
      globalRefs,
      // 확장 쪽이 HTML 에 심은 전역을 웹뷰가 읽는 것(경계를 넘는 주입) — 의존으로 모으지 않는다
      injectedGlobals,
      libraries: [...side.libraries.entries()]
        .sort((a, b) => byKey(a[0], b[0]))
        .map(([name, users]) => ({ name, users: [...users].sort(byKey) })),
      platform: [...side.platform].sort(byKey),
      internalCommands: side.internalCommands,
      unresolvedCommands: side.unresolvedCommands,
      unpairedSends: side.unpairedSends,
      unpairedReceives: side.unpairedReceives,
      // 구문 오류가 난 파일(추출기가 셀 때만 — tree-sitter) — 그 파일의 사실은 덜 뽑혔을 수 있다
      ...(parseIssues ? { parseIssues } : {}),
    },
  };
}

module.exports = { buildStructure, scanWorkspaceCommands, HOST_BLOCK, OUTSIDE_BLOCK, STRUCTURE_SCHEMA, CHANNEL };
