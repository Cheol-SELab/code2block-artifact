"use strict";

/*----------------------------------------------------------------------------+-
[code2block/evaluate] 정답 대조 — 인터페이스의 재현율·정밀도(계획서 §8.3 RQ2 · 결정 D7·D10)
-+----------------------------------------------------------------------------+-
- 정답 형식 `code-sv-gold-v0.2`(2026-11-16 — 아이템 단위, 사람 2명이 작성 시트로 따로 쓴다 · scripts/code2block-gold.js)
    {
      "schema": "code-sv-gold-v0.2",
      "input": "packages/selab-collab",          // 저장소 기준 입력 폴더
      "author": "작성자 1",                       // 역할로만 적는다(실명 금지)
      "items": [
        { "channel": "VS Code 이벤트",              // 관계 유형
          "name": "workspace.onDidChangeTextDocument",   // 교환 식별자(메시지 타입 · 명령 이름 · 이벤트 이름)
          "from": "external:VS Code 호스트",         // 출발 블록
          "to": "file:src/collab/CollabSession.js",  // 도착 블록
          "locations": [{ "path": "src/collab/CollabSession.js", "line": 357 }],   // 원본 위치(여러 개 가능 · 선택)
          "note": "선택 — 판단 근거", "tags": ["선택 — 경계 사례 표지"], "rows": ["작성 시트 행 id"] }
      ],
      "unsure": [ …같은 꼴… ],    // 선택 — 「모름」으로 남긴 것(대조에서는 정답이 아니다 · 오탐 중 몇 건이 여기 걸리는지만 센다)
      "rejected": [ …같은 꼴… ]   // 선택 — 「아님」으로 판정한 후보(기록용, 대조에 안 쓴다)
    }
  * 인터페이스는 아이템에서 만든다 — (채널, 끝 쌍 {from, to})마다 하나.
- 정답 형식 `code-sv-gold-v0.1`(계속 읽는다 — 인터페이스 단위)
    { "schema": "code-sv-gold-v0.1", "input": …, "author": …,
      "interfaces": [ { "channel": "VS Code 이벤트", "ends": ["external:VS Code 호스트", "file:src/…"],
                        "items": ["workspace.onDidChangeTextDocument"], "note": "…" } ] }
  * ends 는 구조층과 같은 꼴 — `file:<입력 폴더 기준 경로>` · `external:<외부 블록 이름>`. 순서는 상관없다.
  * channel 은 구조층의 채널 이름(웹뷰 메시지 · VS Code 명령 · VS Code 이벤트) 또는 새 이름(지금 추출기가 못 잡는 채널 — 재현율에서 빠짐으로 잡힌다).
- 대조(결정 D10)
  * 인터페이스 엄격 = (채널, 끝 쌍) 일치 · 느슨 = 끝 쌍만 일치(채널 이름이 갈린 것을 따로 본다)
  * 아이템 = 엄격 일치한 인터페이스 안에서 코드 이름 일치 = (채널, 끝 쌍, 이름) 일치(놓친 인터페이스의 아이템은 전부 빠짐으로 센다)
  * 방향 아이템(itemsDirected) = (채널, 출발, 도착, 이름) 일치 — 정답 아이템이 모두 출발·도착을 가질 때만(v0.2)
  * 채널별(byChannel) — 채널마다 인터페이스·아이템 정밀도·재현율·F1
  * 오탐(falsePositives) · 미탐(falseNegatives) — 아이템 전부를 위치와 함께(미탐에는 놓친 인터페이스의 아이템도 든다).
    itemMissed · itemExtra 는 v0.1 때 뜻 그대로(엄격 일치 인터페이스 안의 것만)
  * 파일 표본(options.files) — 끝 하나라도 그 파일인 인터페이스·아이템만 센다(표본 파일은 사람이 처음부터 끝까지 읽어 빠짐을 메운 범위)
  * 정답 대 정답(compareGolds)도 같은 함수 — 저자 2인 일치도(F1)
- 범위: 파일 단위 구조층만 — 정답은 파일 쌍으로 쓰므로 폴더 단위 개요는 대조하지 않는다
-+----------------------------------------------------------------------------*/

const GOLD_SCHEMA = "code-sv-gold-v0.1";
const GOLD_SCHEMA_V2 = "code-sv-gold-v0.2";
const GOLD_SCHEMAS = [GOLD_SCHEMA, GOLD_SCHEMA_V2];
const EVALUATION_SCHEMA = "code-sv-evaluation-v0.2";
const END_PATTERN = /^(file|external):./;

function pairKey(ends) {
  return [...ends].sort().join("\0");
}

function ratio(n, d) {
  return d === 0 ? null : Math.round((n / d) * 1000) / 1000;
}

function scores(matched, predicted, gold) {
  const precision = ratio(matched, predicted);
  const recall = ratio(matched, gold);
  const f1 = precision === null || recall === null || precision + recall === 0 ? null : Math.round(((2 * precision * recall) / (precision + recall)) * 1000) / 1000;
  return { matched, predicted, gold, precision, recall, f1 };
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const locKey = (l) => `${l.path}:${l.line}`;

function mergeLocations(into, more) {
  const seen = new Set(into.map(locKey));
  for (const l of more || []) {
    if (!l || !l.path) continue;
    if (!seen.has(locKey(l))) {
      seen.add(locKey(l));
      into.push({ path: l.path, line: l.line });
    }
  }
  into.sort((a, b) => byText(a.path, b.path) || a.line - b.line);
  return into;
}

// 예측(구조층 인터페이스) · v0.1 정답 인터페이스 · v0.2 정답 아이템을 하나의 꼴로 — { interfaces: [{channel, ends}], items: [기록] }.
// 아이템 기록: { channel, ends(정렬), name, from, to, locations, note, tags } — 같은 (채널, 끝 쌍, 이름)은 하나로 합친다.
function fromInterfaces(list) {
  const interfaces = [];
  const items = [];
  for (const i of list || []) {
    const ends = [...i.ends].sort();
    interfaces.push({ channel: i.channel, ends });
    for (const x of i.items || []) {
      if (typeof x === "string") items.push({ channel: i.channel, ends, name: x, from: null, to: null, locations: [], note: i.note || null, tags: [] });
      else items.push({ channel: i.channel, ends, name: x.name, from: x.from || null, to: x.to || null, locations: mergeLocations([], x.evidence || x.locations), note: x.note || null, tags: x.tags || [] });
    }
  }
  return { interfaces, items };
}

function fromGoldItems(list) {
  const items = (list || []).map((x) => ({
    channel: x.channel,
    ends: [x.from, x.to].sort(),
    name: x.name,
    from: x.from,
    to: x.to,
    locations: mergeLocations([], x.locations),
    note: x.note || null,
    tags: x.tags || [],
  }));
  return { interfaces: items.map((x) => ({ channel: x.channel, ends: x.ends })), items };
}

function setOf(gold) {
  return gold && gold.schema === GOLD_SCHEMA_V2 ? fromGoldItems(gold.items) : fromInterfaces(gold.interfaces);
}

const strictKey = (i) => `${i.channel}\0${pairKey(i.ends)}`;
const itemKey = (x) => `${x.channel}\0${pairKey(x.ends)}\0${x.name}`;
const directedKey = (x) => `${x.channel}\0${x.from}\0${x.to}\0${x.name}`;

function touchesFiles(ends, files) {
  return ends.some((e) => e.startsWith("file:") && files.has(e.slice(5)));
}

// 같은 키는 하나로(위치·비고 합침) — Map(키 → 기록)
function indexItems(items, keyOf) {
  const map = new Map();
  for (const x of items) {
    const k = keyOf(x);
    const had = map.get(k);
    if (!had) map.set(k, { ...x, locations: [...x.locations] });
    else {
      mergeLocations(had.locations, x.locations);
      if (x.note && had.note !== x.note) had.note = had.note ? `${had.note} / ${x.note}` : x.note;
    }
  }
  return map;
}

function view(x, extra) {
  return { channel: x.channel, name: x.name, from: x.from, to: x.to, ends: x.ends, locations: x.locations, ...(x.note ? { note: x.note } : {}), ...(x.tags && x.tags.length ? { tags: x.tags } : {}), ...(extra || {}) };
}

const byItem = (a, b) => byText(a.channel, b.channel) || byText(pairKey(a.ends), pairKey(b.ends)) || byText(a.name, b.name);

// 두 집합(예측 · 정답)을 대조해 리턴한다. options.files = 파일 표본(입력 폴더 기준 경로 목록) · options.unsure = 「모름」 아이템 목록(v0.2 꼴).
function compareSets(predictedSet, goldSet, options = {}) {
  const files = options.files ? new Set(options.files) : null;
  const keep = (x) => !files || touchesFiles(x.ends, files);
  const predicted = { interfaces: predictedSet.interfaces.filter(keep), items: predictedSet.items.filter(keep) };
  const gold = { interfaces: goldSet.interfaces.filter(keep), items: goldSet.items.filter(keep) };

  const predStrict = new Map(predicted.interfaces.map((i) => [strictKey(i), i]));
  const goldStrict = new Map(gold.interfaces.map((i) => [strictKey(i), i]));
  const predPairs = new Set(predicted.interfaces.map((i) => pairKey(i.ends)));
  const goldPairs = new Set(gold.interfaces.map((i) => pairKey(i.ends)));
  const predItems = indexItems(predicted.items, itemKey);
  const goldItems = indexItems(gold.items, itemKey);

  const strict = [...goldStrict.keys()].filter((k) => predStrict.has(k)).length;
  const loose = [...goldPairs].filter((k) => predPairs.has(k)).length;
  const itemMatched = [...goldItems.keys()].filter((k) => predItems.has(k)).length;

  // v0.1 때 뜻 그대로 — 엄격 일치 인터페이스 안에서만
  const itemMissed = [];
  const itemExtra = [];
  for (const [k, g] of goldItems) if (predStrict.has(strictKey(g)) && !predItems.has(k)) itemMissed.push({ ends: g.ends, item: g.name });
  for (const [k, p] of predItems) if (goldStrict.has(strictKey(p)) && !goldItems.has(k)) itemExtra.push({ ends: p.ends, item: p.name });

  // 오탐 · 미탐 — 아이템 전부, 위치와 함께
  const unsureKeys = new Set(options.unsure ? [...indexItems(fromGoldItems(options.unsure).items, itemKey).keys()] : []);
  const falsePositives = [...predItems].filter(([k]) => !goldItems.has(k)).map(([k, p]) => view(p, unsureKeys.has(k) ? { unsure: true } : null)).sort(byItem);
  const falseNegatives = [...goldItems].filter(([k]) => !predItems.has(k)).map(([, g]) => view(g)).sort(byItem);

  // 채널별
  const channels = [...new Set([...predStrict.values(), ...goldStrict.values()].map((i) => i.channel).concat([...predItems.values(), ...goldItems.values()].map((x) => x.channel)))].sort(byText);
  const byChannel = {};
  for (const ch of channels) {
    const gi = [...goldStrict].filter(([, i]) => i.channel === ch);
    const pi = [...predStrict].filter(([, i]) => i.channel === ch);
    const gt = [...goldItems].filter(([, x]) => x.channel === ch);
    const pt = [...predItems].filter(([, x]) => x.channel === ch);
    byChannel[ch] = {
      interfaces: scores(gi.filter(([k]) => predStrict.has(k)).length, pi.length, gi.length),
      items: scores(gt.filter(([k]) => predItems.has(k)).length, pt.length, gt.length),
    };
  }

  // 방향 아이템 — 정답·예측 아이템이 모두 출발·도착을 가질 때만
  let itemsDirected = null;
  const allDirected = (list) => list.every((x) => x.from && x.to);
  if (gold.items.length && allDirected(gold.items) && allDirected(predicted.items)) {
    const pd = indexItems(predicted.items, directedKey);
    const gd = indexItems(gold.items, directedKey);
    itemsDirected = scores([...gd.keys()].filter((k) => pd.has(k)).length, pd.size, gd.size);
  }

  return {
    ...(files ? { scope: { files: [...files].sort(byText) } } : {}),
    interfaces: scores(strict, predStrict.size, goldStrict.size),
    interfacesLoose: scores(loose, predPairs.size, goldPairs.size),
    items: scores(itemMatched, predItems.size, goldItems.size),
    itemsDirected,
    byChannel,
    missed: [...goldStrict].filter(([k]) => !predStrict.has(k)).map(([, g]) => ({ channel: g.channel, ends: g.ends })),
    extra: [...predStrict].filter(([k]) => !goldStrict.has(k)).map(([, p]) => ({ channel: p.channel, ends: p.ends })),
    itemMissed,
    itemExtra,
    falsePositives,
    falseNegatives,
    unsureHits: falsePositives.filter((x) => x.unsure).length,
  };
}

// 예측 인터페이스 목록과 정답 인터페이스 목록(v0.1 꼴 — { channel, ends, items })을 대조해 리턴한다.
function compareInterfaceSets(predictedList, goldList, options) {
  return compareSets(fromInterfaces(predictedList), fromInterfaces(goldList), options);
}

function checkLocations(list, where, problems) {
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    problems.push(`${where}: locations 는 배열`);
    return;
  }
  list.forEach((l, k) => {
    if (!l || typeof l.path !== "string" || !l.path || !Number.isInteger(l.line) || l.line < 1) problems.push(`${where}.locations[${k}]: { path, line(1 이상 정수) } 가 아니다`);
  });
}

function checkItemV2(x, where, problems) {
  if (!x || !x.channel) problems.push(`${where}: channel 없음`);
  if (!x || !x.name) problems.push(`${where}: name 없음`);
  for (const side of ["from", "to"]) if (!x || !END_PATTERN.test(x[side] || "")) problems.push(`${where}: ${side} 형식 ${x ? x[side] : x}`);
  if (x && x.from && x.from === x.to) problems.push(`${where}: 출발과 도착이 같다`);
  if (x) checkLocations(x.locations, where, problems);
}

// 정답 파일 내용을 검사한다. 문제 목록을 리턴한다(빈 배열 = 정상).
function checkGold(gold) {
  const problems = [];
  if (!gold || !GOLD_SCHEMAS.includes(gold.schema)) problems.push(`schema 가 ${GOLD_SCHEMAS.join(" · ")} 가 아니다`);
  if (gold && gold.schema === GOLD_SCHEMA_V2) {
    if (!Array.isArray(gold.items)) {
      problems.push("items 배열이 없다");
      return problems;
    }
    const seen = new Set();
    gold.items.forEach((x, n) => {
      checkItemV2(x, `items[${n}]`, problems);
      const k = x && `${x.channel}\0${x.from}\0${x.to}\0${x.name}`;
      if (seen.has(k)) problems.push(`items[${n}]: 같은 (채널, 출발, 도착, 이름)이 두 번 — ${x.name}`);
      seen.add(k);
    });
    for (const extra of ["unsure", "rejected"]) {
      if (gold[extra] !== undefined && !Array.isArray(gold[extra])) problems.push(`${extra} 는 배열`);
    }
    // 「모름」 은 출발·도착을 모르는 채(`?`)일 수 있다 — 채널·이름만 본다
    if (Array.isArray(gold.unsure)) gold.unsure.forEach((x, n) => (!x || !x.channel || !x.name) && problems.push(`unsure[${n}]: 채널·이름이 필요하다`));
    return problems;
  }
  if (!Array.isArray(gold && gold.interfaces)) {
    problems.push("interfaces 배열이 없다");
    return problems;
  }
  gold.interfaces.forEach((i, n) => {
    if (!i.channel) problems.push(`interfaces[${n}]: channel 없음`);
    if (!Array.isArray(i.ends) || i.ends.length !== 2) problems.push(`interfaces[${n}]: ends 는 둘`);
    else for (const e of i.ends) if (!END_PATTERN.test(e)) problems.push(`interfaces[${n}]: 끝 형식 ${e}`);
  });
  return problems;
}

function assertGold(gold) {
  const problems = checkGold(gold);
  if (problems.length) throw new Error(`정답 파일 오류: ${problems.join(" / ")}`);
}

// 구조층(파일 단위)을 정답과 대조한 기록을 리턴한다. options.files = 파일 표본으로 범위를 좁힌다.
function evaluateStructure(structure, gold, options = {}) {
  if (structure.unit === "folder") throw new Error("정답 대조는 파일 단위 구조층만 한다(폴더 단위 개요는 대상이 아니다)");
  assertGold(gold);
  return {
    schema: EVALUATION_SCHEMA,
    input: gold.input || null,
    goldSchema: gold.schema,
    goldAuthor: gold.author || null,
    ...compareSets(fromInterfaces(structure.interfaces), setOf(gold), { ...options, unsure: gold.unsure }),
  };
}

// 정답 두 벌의 일치도(한쪽을 예측으로 본 대조 — F1 은 방향과 무관)를 리턴한다. v0.1 · v0.2 를 섞어도 된다.
function compareGolds(goldA, goldB, options = {}) {
  assertGold(goldA);
  assertGold(goldB);
  return { schema: EVALUATION_SCHEMA, kind: "agreement", authors: [goldA.author || null, goldB.author || null], ...compareSets(setOf(goldA), setOf(goldB), options) };
}

module.exports = { evaluateStructure, compareGolds, compareInterfaceSets, checkGold, GOLD_SCHEMA, GOLD_SCHEMA_V2, GOLD_SCHEMAS, EVALUATION_SCHEMA };
