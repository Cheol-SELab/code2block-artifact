#!/usr/bin/env node
"use strict";

/*----------------------------------------------------------------------------+-
code2block-gold — 정답(RQ2) 작성 시트 만들기 · 받기 · 두 작성자 일치도(연구용, 2026-11-16)
-+----------------------------------------------------------------------------+-
- 하위 명령(아무 폴더에서 node <스킬>/source2block/scripts/code2block-gold.js <명령> …)
  * sheet  --a <A 일괄 폴더> --b <B 일괄 폴더> --repo <입력 저장소 루트> [--rev <커밋>] --out <폴더> <패키지 이름>...
           [--sample-with 3] [--sample-without 2] [--seed code-sv-gold] [--force]
      후보 = A·B 구조층(<일괄 폴더>/<패키지>/meta/<패키지>_sv.json)의 인터페이스 아이템 합집합 + 양쪽의 짝 없는 송신·수신·명령.
      <out>/작성자용/<패키지>-시트.csv          — 눈가림 판(A/B 출처 칸 없음) · 작성자에게 준다
      <out>/작성자용/<패키지>-표본파일.csv      — 처음부터 끝까지 읽을 파일(두 작성자 같은 목록)
      <out>/관리자용-원본/<패키지>-시트-원본.csv — A/B 칸이 있는 판 · 작성자에게 주지 않는다
      <out>/관리자용-원본/시트-정보.json       — 행 수 · 출처 · 판(도구 커밋 · 구조층 sha256)
      --rev 를 주면 원문을 그 커밋에서 읽는다(git cat-file) — 작업 트리가 바뀌어도 같은 시트.
  * import --sheet <채운 시트.csv> --input <저장소 기준 입력 폴더> --author <역할 이름> --out <gold.json> [--partial] [--force]
      채운 시트(작성자 1명) → 정답 code-sv-gold-v0.2. 사람이 덧붙인 행(id 가 R-숫자 꼴이 아닌 행)도 받는다.
      --partial 이 없으면 판정 빈 후보 행이 하나라도 있을 때 멈춘다.
  * agree  --sheet1 <a.csv> --sheet2 <b.csv> --out <폴더> --name <패키지> [--authors "작성자 1,작성자 2"] [--force]
      <out>/<이름>-일치도.json · <이름>-일치도.md(불일치 목록 — 합의 회의용) · <이름>-합의시트.csv(일치한 판정은 채우고 갈린 것은 비움 —
      회의에서 채운 뒤 import 하면 합의 정답)
  * evaluate --structure <구조층 _sv.json> --gold <gold.json> [--sample <표본파일.csv>] [--out <파일>]
      정답 대조(lib/evaluate.js) — --sample 이면 표본 파일에 닿는 관계만 센다
- 판정 값: 진짜 · 아님 · 모름 (진짜 관계 · O · X · ? 도 받는다). 출발·도착은 `file:<입력 폴더 기준 경로>` · `external:<이름>` · 모르면 `?`.
- CSV 는 UTF-8 BOM · CRLF(엑셀에서 바로 연다). 받을 때 UTF-8 이 아니면 EUC-KR(엑셀 「CSV(쉼표로 분리)」 저장)로 읽고 알린다.
- 다시 만들어도 같은 시트(정렬 · 표본 고르기가 결정적). 이미 있는 파일은 --force 없이는 덮지 않는다(채운 시트 보호).
-+----------------------------------------------------------------------------*/

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync, spawnSync } = require("child_process");
const { evaluateStructure, compareGolds, checkGold, GOLD_SCHEMA_V2 } = require("../lib/evaluate");

const SHEET_SCHEMA = "code-sv-gold-sheet-v0.1";
const UNKNOWN = "?";
const CHANNEL_ORDER = ["웹뷰 메시지", "VS Code 명령", "VS Code 이벤트"];
const COL = {
  id: "id",
  channel: "채널",
  kind: "종류",
  name: "이름",
  from: "출발",
  to: "도착",
  locations: "근거 위치",
  text: "근거 원문",
  hint: "참고 위치(문자열 검색)",
  a: "A",
  b: "B",
  judge: "판정",
  fixFrom: "맞는 출발",
  fixTo: "맞는 도착",
  tags: "사례 표지",
  note: "비고",
};
const BLIND_COLUMNS = ["id", "channel", "kind", "name", "from", "to", "locations", "text", "hint", "judge", "fixFrom", "fixTo", "tags", "note"];
const FULL_COLUMNS = ["id", "channel", "kind", "name", "from", "to", "locations", "text", "hint", "a", "b", "judge", "fixFrom", "fixTo", "tags", "note"];
const KIND = {
  message: "송수신 짝",
  command: "명령 호출",
  provided: "명령 제공(다른 패키지가 부름)",
  event: "이벤트 구독",
  send: "송신만(상대 못 찾음)",
  receive: "수신만(상대 못 찾음)",
  unresolved: "명령 호출(주인 못 찾음)",
};
const CANDIDATE_ID = /^R-\d+$/;
const JUDGE = { yes: "진짜", no: "아님", unsure: "모름" };

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const locKey = (l) => `${l.path}:${l.line}`;

// ── CSV ─────────────────────────────────────────────────────────────────────
function csvCell(v) {
  let s = v === null || v === undefined ? "" : String(v);
  // 엑셀이 수식으로 읽지 않게(=, +, -, @ 로 시작) 앞에 공백 하나 — 받을 때 앞뒤 공백은 지운다
  if (/^[=+\-@]/.test(s)) s = ` ${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows) {
  return `﻿${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

function parseCsv(text) {
  const s = text.replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

// 바이트 → 글. UTF-8 이 아니면 EUC-KR(엑셀 기본 CSV 저장)로 읽는다.
function decodeSheet(buffer) {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buffer), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("euc-kr").decode(buffer), encoding: "euc-kr" };
  }
}

// CSV 글 → 행 객체 목록(머리글 이름으로 칸을 찾는다 — 칸 순서 · 눈가림 판/원본 판 무관)
function sheetObjects(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error("시트가 비었다");
  const header = rows[0].map((h) => h.trim());
  const keyOf = Object.fromEntries(Object.entries(COL).map(([k, h]) => [h, k]));
  const keys = header.map((h) => keyOf[h] || `extra:${h}`);
  for (const need of ["id", "channel", "name", "from", "to", "locations", "judge"]) {
    if (!keys.includes(need)) throw new Error(`시트에 「${COL[need]}」 칸이 없다`);
  }
  return rows.slice(1).map((r, n) => {
    const o = { _line: n + 2 };
    keys.forEach((k, i) => (o[k] = (r[i] || "").trim()));
    return o;
  });
}

function readSheet(file) {
  const { text, encoding } = decodeSheet(fs.readFileSync(file));
  return { rows: sheetObjects(text), encoding };
}

// ── 후보 만들기(순수 — 시험에서 바로 부른다) ─────────────────────────────────
function structureItems(sv) {
  return (sv.interfaces || []).flatMap((i) => i.items.map((it) => ({ channel: i.channel, name: it.name, from: it.from, to: it.to, evidence: it.evidence || [] })));
}

function itemKind(channel, from) {
  if (channel === "웹뷰 메시지") return KIND.message;
  if (channel === "VS Code 이벤트") return KIND.event;
  if (channel === "VS Code 명령") return from.startsWith("external:") ? KIND.provided : KIND.command;
  return channel;
}

function addLocations(row, list) {
  const seen = new Set(row.locations.map(locKey));
  for (const l of list) if (!seen.has(locKey(l))) (seen.add(locKey(l)), row.locations.push({ path: l.path, line: l.line }));
  row.locations.sort((a, b) => byText(a.path, b.path) || a.line - b.line);
}

// A·B 구조층 → 후보 행 목록(id · 채널 · 종류 · 이름 · 출발 · 도착 · 위치 · A · B). A·B 칸 값: 아이템 · 짝 없음 · ""
function buildCandidates(svA, svB) {
  const rows = new Map();
  const sources = [["a", svA], ["b", svB]];
  for (const [who, sv] of sources) {
    for (const it of structureItems(sv)) {
      const key = `item\0${it.channel}\0${it.name}\0${it.from}\0${it.to}`;
      if (!rows.has(key)) rows.set(key, { channel: it.channel, kind: itemKind(it.channel, it.from), name: it.name, from: it.from, to: it.to, locations: [], a: "", b: "" });
      const row = rows.get(key);
      row[who] = "아이템";
      addLocations(row, it.evidence);
    }
  }
  const items = [...rows.values()];
  for (const [who, sv] of sources) {
    const side = sv.sidecar || {};
    const loose = [
      ...(side.unpairedSends || []).map((x) => ({ kind: KIND.send, channel: "웹뷰 메시지", name: x.type, from: `file:${x.path}`, to: UNKNOWN, at: x })),
      ...(side.unpairedReceives || []).map((x) => ({ kind: KIND.receive, channel: "웹뷰 메시지", name: x.type, from: UNKNOWN, to: `file:${x.path}`, at: x })),
      ...(side.unresolvedCommands || []).map((x) => ({ kind: KIND.unresolved, channel: "VS Code 명령", name: x.command, from: `file:${x.path}`, to: UNKNOWN, at: x })),
    ];
    for (const u of loose) {
      const file = `file:${u.at.path}`;
      // 다른 추출기가 짝지은 아이템이 있으면 그 행에 「짝 없음」으로 적는다(행을 따로 만들지 않는다)
      const paired = items.find((r) => r.channel === u.channel && r.name === u.name && (u.to === UNKNOWN ? r.from === file : r.to === file));
      if (paired) {
        if (!paired[who]) paired[who] = "짝 없음";
        continue;
      }
      const key = `loose\0${u.kind}\0${u.name}\0${u.at.path}`;
      if (!rows.has(key)) rows.set(key, { channel: u.channel, kind: u.kind, name: u.name, from: u.from, to: u.to, locations: [], a: "", b: "" });
      const row = rows.get(key);
      row[who] = "짝 없음";
      addLocations(row, [{ path: u.at.path, line: u.at.line }]);
    }
  }
  const order = (c) => (CHANNEL_ORDER.includes(c) ? CHANNEL_ORDER.indexOf(c) : CHANNEL_ORDER.length);
  const first = (r) => r.locations[0] || { path: "", line: 0 };
  const list = [...rows.values()].sort(
    (x, y) => order(x.channel) - order(y.channel) || byText(first(x).path, first(y).path) || first(x).line - first(y).line || byText(x.name, y.name) || byText(x.from, y.from) || byText(x.to, y.to),
  );
  const width = Math.max(3, String(list.length).length);
  list.forEach((r, i) => (r.id = `R-${String(i + 1).padStart(width, "0")}`));
  return list;
}

// ── 원문 읽기 · 근거 줄 · 문자열 검색 ────────────────────────────────────────
const CODE_FILE = /\.(m?js|cjs|jsx|ts|tsx|mts|cts|html?)$/;
const isSearchable = (p) => CODE_FILE.test(p) || /(^|\/)package\.json$/.test(p);

// 입력 폴더의 파일 글을 읽는다 — rev 가 있으면 그 커밋의 것(git cat-file --batch), 없으면 작업 트리.
function readPackageFiles(repo, inputPath, rev) {
  const files = new Map();
  if (rev) {
    const listing = execFileSync("git", ["-C", repo, "ls-tree", "-r", "--name-only", rev, "--", `${inputPath}/`], { encoding: "utf8", maxBuffer: 64 << 20 });
    const names = listing.split("\n").filter(Boolean).filter((p) => isSearchable(p));
    const out = spawnSync("git", ["-C", repo, "cat-file", "--batch"], { input: names.map((p) => `${rev}:${p}`).join("\n") + "\n", maxBuffer: 1 << 30 });
    if (out.status !== 0) throw new Error(`git cat-file 실패: ${out.stderr}`);
    const buf = out.stdout;
    let pos = 0;
    for (const p of names) {
      const nl = buf.indexOf(10, pos);
      const head = buf.slice(pos, nl).toString("utf8").split(" ");
      pos = nl + 1;
      if (head[1] === "missing") continue;
      const size = Number(head[2]);
      files.set(p.slice(inputPath.length + 1), buf.slice(pos, pos + size).toString("utf8"));
      pos += size + 1;
    }
    return files;
  }
  const root = path.join(repo, inputPath);
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".git")) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else {
        const rel = path.relative(root, full).split(path.sep).join("/");
        if (isSearchable(rel)) files.set(rel, fs.readFileSync(full, "utf8"));
      }
    }
  };
  walk(root);
  return files;
}

function linesOf(files) {
  const cache = new Map();
  return (p) => {
    if (!cache.has(p)) cache.set(p, files.has(p) ? files.get(p).split(/\r?\n/) : null);
    return cache.get(p);
  };
}

function shortLine(text, max = 80) {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// name 을 문자열 상수로 적은 줄(파일:줄) — skip 파일 제외
function literalHits(files, lines, name, onlyFile, skipFiles) {
  const re = new RegExp(`['"\`]${escapeRegExp(name)}['"\`]`);
  const hits = [];
  const paths = onlyFile ? [onlyFile] : [...files.keys()].sort(byText);
  for (const p of paths) {
    if (skipFiles.has(p)) continue;
    const ls = lines(p);
    if (!ls) continue;
    ls.forEach((l, i) => re.test(l) && hits.push({ path: p, line: i + 1 }));
  }
  return hits;
}

function formatLocations(list) {
  return list.map(locKey).join("; ");
}

function formatHits(hits, max = 5) {
  if (!hits.length) return "";
  const shown = hits.slice(0, max).map(locKey).join("; ");
  return hits.length > max ? `${shown}; …외 ${hits.length - max}건` : shown;
}

// 후보 행에 근거 원문 · 참고 위치를 붙인다(files = 입력 폴더 기준 경로 → 글)
function annotateRows(rows, files) {
  const lines = linesOf(files);
  for (const r of rows) {
    const shown = r.locations.slice(0, 3).map((l, i) => {
      const ls = lines(l.path);
      const t = ls && ls[l.line - 1] !== undefined ? shortLine(ls[l.line - 1]) : "(원문 없음)";
      return r.locations.length > 1 ? `[${i + 1}] ${t}` : t;
    });
    r.text = shown.join(" ¦ ") + (r.locations.length > 3 ? ` ¦ …외 ${r.locations.length - 3}곳` : "");
    const evidenceFiles = new Set(r.locations.map((l) => l.path));
    let hits = [];
    if (r.kind === KIND.message && r.to.startsWith("file:") && !evidenceFiles.has(r.to.slice(5))) hits = literalHits(files, lines, r.name, r.to.slice(5), new Set());
    else if (r.kind === KIND.send || r.kind === KIND.receive || r.kind === KIND.unresolved) hits = literalHits(files, lines, r.name, null, evidenceFiles);
    r.hint = formatHits(hits);
  }
  return rows;
}

// ── 파일 표본(재현율 보완 — 처음부터 끝까지 읽을 파일) ────────────────────────
const NOT_PRODUCT = /(^|\/)(dev-harness|tests?|__tests__|fixtures?|test-fixtures|scripts)\/|\.(selfcheck|test|spec)\.[cm]?[jt]sx?$/;

function pickSample(blockPaths, files, rows, options = {}) {
  const withN = options.with === undefined ? 3 : options.with;
  const withoutN = options.without === undefined ? 2 : options.without;
  const seed = options.seed || "code-sv-gold";
  const minLines = options.minLines || 30;
  const maxLines = options.maxLines || 1200;
  const touching = new Map();
  for (const r of rows) {
    const set = new Set([r.from, r.to].filter((e) => e.startsWith("file:")).map((e) => e.slice(5)).concat(r.locations.map((l) => l.path)));
    for (const p of set) touching.set(p, (touching.get(p) || 0) + 1);
  }
  const rank = (p) => crypto.createHash("sha256").update(`${seed}\0${p}`).digest("hex");
  const pool = blockPaths
    .filter((p) => CODE_FILE.test(p) && !NOT_PRODUCT.test(p) && files.has(p))
    .map((p) => ({ path: p, lines: files.get(p).split(/\r?\n/).length, rows: touching.get(p) || 0 }))
    .filter((f) => f.lines >= minLines && f.lines <= maxLines)
    .sort((x, y) => byText(rank(x.path), rank(y.path)));
  const chosen = [...pool.filter((f) => f.rows > 0).slice(0, withN), ...pool.filter((f) => f.rows === 0).slice(0, withoutN)];
  return chosen.sort((x, y) => byText(x.path, y.path));
}

// ── 판정 읽기 · 정답 만들기 ──────────────────────────────────────────────────
function normJudge(v) {
  const s = String(v || "").trim().toLowerCase();
  if (!s) return "";
  if (/^(진짜|진짜 관계|관계|맞음|o|y|yes|예|1|true)$/.test(s)) return JUDGE.yes;
  if (/^(아님|아니오|아니다|x|n|no|0|false)$/.test(s)) return JUDGE.no;
  if (/^(모름|\?|보류|unsure)$/.test(s)) return JUDGE.unsure;
  return null;
}

function normEnd(v) {
  const s = String(v || "").trim();
  if (!s || s === UNKNOWN) return s ? UNKNOWN : "";
  if (/^(file|external):/.test(s)) return s.replace(/^(file|external):\s*/, "$1:");
  if (s.includes("/") || /\.[a-z]{1,4}$/i.test(s)) return `file:${s.replace(/\\/g, "/").replace(/^\.\//, "")}`;
  return `external:${s}`;
}

function parseLocations(v) {
  const out = [];
  const bad = [];
  for (const token of String(v || "").split(/[;\n]+/).map((t) => t.trim()).filter(Boolean)) {
    if (/^…?외 \d+/.test(token)) continue;
    const m = token.match(/^(.+):(\d+)$/);
    if (m && Number(m[2]) >= 1) out.push({ path: m[1].trim().replace(/\\/g, "/"), line: Number(m[2]) });
    else bad.push(token);
  }
  return { locations: out, bad };
}

function splitTags(v) {
  return String(v || "").split(/[,;]+/).map((t) => t.trim()).filter(Boolean);
}

// 행 하나의 판정 · 실제 끝(맞는 출발·도착이 있으면 그것)을 리턴한다
function readRow(r) {
  const added = !CANDIDATE_ID.test(r.id || "");
  let judge = normJudge(r.judge);
  const from = normEnd(r.fixFrom) || normEnd(r.from);
  const to = normEnd(r.fixTo) || normEnd(r.to);
  const { locations, bad } = parseLocations(r.locations);
  return { added, judge, rawJudge: r.judge, from, to, locations, bad, channel: r.channel, name: r.name, tags: splitTags(r.tags), note: r.note || "", id: r.id || "", line: r._line };
}

const goldKey = (x) => `${x.channel}\0${x.from}\0${x.to}\0${x.name}`;

// 채운 시트 행 목록 → { gold, warnings, errors }
function importRows(rows, options = {}) {
  const errors = [];
  const warnings = [];
  const groups = { yes: new Map(), unsure: [], no: [] };
  for (const r of rows) {
    const x = readRow(r);
    const where = `${x.line}행(${x.id || "id 없음"})`;
    if (x.judge === null) {
      errors.push(`${where}: 판정 값 「${x.rawJudge}」 을 모른다(진짜 · 아님 · 모름)`);
      continue;
    }
    if (!x.judge && x.added) {
      x.judge = JUDGE.yes;
      warnings.push(`${where}: 덧붙인 행의 판정이 비어 「진짜」 로 받았다`);
    }
    if (!x.judge) {
      (options.partial ? warnings : errors).push(`${where}: 판정이 비었다`);
      continue;
    }
    if (!x.channel || !x.name) {
      errors.push(`${where}: 채널·이름이 필요하다`);
      continue;
    }
    if (x.bad.length) errors.push(`${where}: 근거 위치를 못 읽었다 — ${x.bad.join(", ")}(경로:줄; 경로:줄)`);
    const entry = { channel: x.channel, name: x.name, from: x.from, to: x.to, locations: x.locations, ...(x.note ? { note: x.note } : {}), ...(x.tags.length ? { tags: x.tags } : {}), rows: [x.id || `추가@${x.line}`] };
    if (x.judge === JUDGE.no) {
      groups.no.push(entry);
      continue;
    }
    if (x.judge === JUDGE.unsure) {
      groups.unsure.push(entry);
      continue;
    }
    const ends = [x.from, x.to];
    if (ends.some((e) => !/^(file|external):./.test(e))) {
      errors.push(`${where}: 「진짜」 인데 출발·도착을 모른다(${x.from || "빈칸"} → ${x.to || "빈칸"}) — 맞는 출발·도착 칸을 채운다`);
      continue;
    }
    if (x.from === x.to) {
      errors.push(`${where}: 출발과 도착이 같다(${x.from})`);
      continue;
    }
    if (x.added && !x.locations.length) warnings.push(`${where}: 덧붙인 행에 근거 위치가 없다`);
    const k = goldKey(entry);
    const had = groups.yes.get(k);
    if (!had) groups.yes.set(k, entry);
    else {
      const seen = new Set(had.locations.map(locKey));
      for (const l of entry.locations) if (!seen.has(locKey(l))) had.locations.push(l);
      had.rows.push(...entry.rows);
      if (entry.note) had.note = had.note ? `${had.note} / ${entry.note}` : entry.note;
      if (entry.tags) had.tags = [...new Set([...(had.tags || []), ...entry.tags])];
      warnings.push(`${where}: ${had.rows[0]} 과 같은 관계라 하나로 합쳤다`);
    }
  }
  const sortItems = (list) => list.sort((a, b) => byText(a.channel, b.channel) || byText(a.from, b.from) || byText(a.to, b.to) || byText(a.name, b.name));
  const items = sortItems([...groups.yes.values()]);
  for (const x of items) x.locations.sort((a, b) => byText(a.path, b.path) || a.line - b.line);
  const gold = {
    schema: GOLD_SCHEMA_V2,
    input: options.input || null,
    author: options.author || null,
    ...(options.source ? { source: options.source } : {}),
    items,
    unsure: sortItems(groups.unsure),
    rejected: sortItems(groups.no),
  };
  if (!errors.length) errors.push(...checkGold(gold));
  return { gold, warnings, errors };
}

// ── 두 작성자 일치도 ─────────────────────────────────────────────────────────
// pairs = [[판정1, 판정2], …] → Cohen's kappa(범주 categories). 판정이 갈릴 여지가 없으면(기대 일치 1) null.
function cohenKappa(pairs, categories) {
  const n = pairs.length;
  if (!n) return { n, observed: null, expected: null, kappa: null };
  const agree = pairs.filter(([x, y]) => x === y).length;
  const po = agree / n;
  let pe = 0;
  for (const c of categories) pe += (pairs.filter(([x]) => x === c).length / n) * (pairs.filter(([, y]) => y === c).length / n);
  const round = (v) => Math.round(v * 1000) / 1000;
  return { n, observed: round(po), expected: round(pe), kappa: pe === 1 ? null : round((po - pe) / (1 - pe)) };
}

const endsText = (x) => `${x.from || "?"} → ${x.to || "?"}`;

function agreeRows(rows1, rows2, options = {}) {
  const authors = options.authors || ["작성자 1", "작성자 2"];
  const cand1 = new Map(rows1.filter((r) => CANDIDATE_ID.test(r.id)).map((r) => [r.id, r]));
  const cand2 = new Map(rows2.filter((r) => CANDIDATE_ID.test(r.id)).map((r) => [r.id, r]));
  const ids = [...new Set([...cand1.keys(), ...cand2.keys()])].sort(byText);
  const pairs3 = [];
  const confusion = {};
  const disagreements = [];
  const consensus = [];
  let blank = 0;
  for (const id of ids) {
    const r1 = cand1.get(id);
    const r2 = cand2.get(id);
    const base = r1 || r2;
    const x1 = r1 ? readRow(r1) : null;
    const x2 = r2 ? readRow(r2) : null;
    const j1 = x1 ? x1.judge : "";
    const j2 = x2 ? x2.judge : "";
    if (j1 && j2) {
      pairs3.push([j1, j2]);
      const k = `${j1}/${j2}`;
      confusion[k] = (confusion[k] || 0) + 1;
    } else blank++;
    const reasons = [];
    if (!r1 || !r2) reasons.push("한쪽 시트에 행이 없다");
    else if (!j1 || !j2 || j1 !== j2) reasons.push(!j1 || !j2 ? "한쪽이 판정하지 않았다" : "판정이 다르다");
    else if (j1 === JUDGE.yes && (x1.from !== x2.from || x1.to !== x2.to)) reasons.push("출발·도착이 다르다");
    const agreed = !reasons.length;
    const locs = parseLocations([base.locations, r1 && r2 ? r2.locations : ""].join(";")).locations;
    const uniq = [...new Map(locs.map((l) => [locKey(l), l])).values()];
    const fix = (side) => {
      if (!agreed) return "";
      const v = side === "from" ? x1.from : x1.to;
      return v !== normEnd(base[side]) ? v : "";
    };
    const notes = [x1 && x1.note ? `${authors[0]}: ${x1.note}` : "", x2 && x2.note ? `${authors[1]}: ${x2.note}` : ""].filter(Boolean).join(" / ");
    const tags = [...new Set([...(x1 ? x1.tags : []), ...(x2 ? x2.tags : [])])].join(", ");
    consensus.push({ ...pick(base, BLIND_COLUMNS), locations: formatLocations(uniq), judge: agreed ? j1 : "", fixFrom: fix("from"), fixTo: fix("to"), tags, note: notes, j1, j2, e1: x1 ? endsText(x1) : "", e2: x2 ? endsText(x2) : "", disagree: agreed ? "" : reasons.join(" · ") });
    if (!agreed) disagreements.push({ id, channel: base.channel, name: base.name, ends: endsText({ from: normEnd(base.from), to: normEnd(base.to) }), locations: base.locations, judge: [j1, j2], endsBy: [x1 ? endsText(x1) : "", x2 ? endsText(x2) : ""], notes: [x1 ? x1.note : "", x2 ? x2.note : ""], reason: reasons.join(" · ") });
  }
  // 덧붙인 행 — (채널, 출발, 도착, 이름)으로 맞춘다
  const addedOf = (rows) => {
    const m = new Map();
    for (const r of rows) {
      if (CANDIDATE_ID.test(r.id)) continue;
      const x = readRow(r);
      if (x.judge && x.judge !== JUDGE.yes) continue;
      m.set(goldKey(x), { r, x });
    }
    return m;
  };
  const add1 = addedOf(rows1);
  const add2 = addedOf(rows2);
  const addedKeys = [...new Set([...add1.keys(), ...add2.keys()])].sort(byText);
  let addedBoth = 0;
  addedKeys.forEach((k, i) => {
    const a = add1.get(k);
    const b = add2.get(k);
    const x = (a || b).x;
    const both = Boolean(a && b);
    if (both) addedBoth++;
    const locs = parseLocations([a ? a.r.locations : "", b ? b.r.locations : ""].join(";")).locations;
    const uniq = [...new Map(locs.map((l) => [locKey(l), l])).values()];
    const notes = [a && a.x.note ? `${authors[0]}: ${a.x.note}` : "", b && b.x.note ? `${authors[1]}: ${b.x.note}` : ""].filter(Boolean).join(" / ");
    consensus.push({ id: `추가-${i + 1}`, channel: x.channel, kind: "사람이 덧붙임", name: x.name, from: x.from, to: x.to, locations: formatLocations(uniq), text: "", hint: "", judge: both ? JUDGE.yes : "", fixFrom: "", fixTo: "", tags: [...new Set([...(a ? a.x.tags : []), ...(b ? b.x.tags : [])])].join(", "), note: notes, j1: a ? JUDGE.yes : "", j2: b ? JUDGE.yes : "", e1: a ? endsText(x) : "", e2: b ? endsText(x) : "", disagree: both ? "" : `${a ? authors[0] : authors[1]} 만 덧붙였다` });
    if (!both) disagreements.push({ id: `추가-${i + 1}`, channel: x.channel, name: x.name, ends: endsText(x), locations: formatLocations(uniq), judge: [a ? JUDGE.yes : "", b ? JUDGE.yes : ""], endsBy: [a ? endsText(x) : "", b ? endsText(x) : ""], notes: [a ? a.x.note : "", b ? b.x.note : ""], reason: `${a ? authors[0] : authors[1]} 만 덧붙였다` });
  });

  const g1 = importRows(rows1, { partial: true, author: authors[0] });
  const g2 = importRows(rows2, { partial: true, author: authors[1] });
  let sets = null;
  if (!g1.errors.length && !g2.errors.length) {
    const c = compareGolds(g1.gold, g2.gold);
    sets = { interfaces: c.interfaces, items: c.items, itemsDirected: c.itemsDirected, byChannel: c.byChannel };
  }
  return {
    schema: "code-sv-gold-agreement-v0.1",
    authors,
    candidates: { rows: ids.length, judgedByBoth: pairs3.length, notJudgedByBoth: blank },
    kappa: cohenKappa(pairs3, [JUDGE.yes, JUDGE.no, JUDGE.unsure]),
    kappaBinary: cohenKappa(pairs3.map(([x, y]) => [x === JUDGE.yes ? JUDGE.yes : "기타", y === JUDGE.yes ? JUDGE.yes : "기타"]), [JUDGE.yes, "기타"]),
    confusion,
    added: { [authors[0]]: add1.size, [authors[1]]: add2.size, both: addedBoth },
    trueSetAgreement: sets,
    importProblems: { [authors[0]]: g1.errors, [authors[1]]: g2.errors },
    disagreements,
    consensus,
  };
}

function pick(row, keys) {
  return Object.fromEntries(keys.map((k) => [k, row[k] || ""]));
}

function agreementMarkdown(result, name) {
  const [a1, a2] = result.authors;
  const k = result.kappa;
  const kb = result.kappaBinary;
  const s = result.trueSetAgreement;
  const cell = (v) => (v === null || v === undefined ? "—" : String(v));
  const esc = (v) => String(v || "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  const lines = [
    `# ${name} 정답 작성 일치도`,
    "",
    `- 작성자: ${a1} · ${a2}`,
    `- 후보 행 ${result.candidates.rows} · 두 사람 모두 판정 ${result.candidates.judgedByBoth} · 한쪽이라도 빈칸 ${result.candidates.notJudgedByBoth}`,
    `- Cohen's kappa(진짜·아님·모름): ${cell(k.kappa)} (관찰 일치 ${cell(k.observed)}, 기대 일치 ${cell(k.expected)})`,
    `- Cohen's kappa(진짜 / 그 밖): ${cell(kb.kappa)}`,
    `- 덧붙인 행: ${a1} ${result.added[a1]} · ${a2} ${result.added[a2]} · 둘 다 ${result.added.both}`,
    s ? `- 「진짜」 집합 F1: 인터페이스 ${cell(s.interfaces.f1)} · 아이템 ${cell(s.items.f1)} · 방향 아이템 ${cell(s.itemsDirected && s.itemsDirected.f1)}` : `- 「진짜」 집합 F1: 계산 못 함(시트 오류 — json 의 importProblems)`,
    "",
    "## 판정 교차표(행 = " + a1 + ", 열 = " + a2 + ")",
    "",
    `| | 진짜 | 아님 | 모름 |`,
    "|---|---|---|---|",
    ...[JUDGE.yes, JUDGE.no, JUDGE.unsure].map((x) => `| ${x} | ${[JUDGE.yes, JUDGE.no, JUDGE.unsure].map((y) => result.confusion[`${x}/${y}`] || 0).join(" | ")} |`),
  ];
  if (s) {
    lines.push("", "## 채널별 「진짜」 집합 F1", "", "| 채널 | 인터페이스 F1 | 아이템 F1 |", "|---|---|---|");
    for (const [ch, v] of Object.entries(s.byChannel)) lines.push(`| ${ch} | ${cell(v.interfaces.f1)} | ${cell(v.items.f1)} |`);
  }
  lines.push("", `## 불일치 ${result.disagreements.length}건 — 합의 회의에서 하나씩 정한다`, "", `합의시트.csv 의 「판정」 이 빈 행이 이 목록이다. 회의에서 채운 뒤 \`import\` 로 합의 정답을 만든다.`, "");
  lines.push(`| id | 채널 | 이름 | 후보 출발 → 도착 | 근거 위치 | ${a1} | ${a2} | 사유 |`, "|---|---|---|---|---|---|---|---|");
  for (const d of result.disagreements) {
    const side = (i) => esc([d.judge[i] || "빈칸", d.judge[i] === JUDGE.yes && d.endsBy[i] && d.endsBy[i] !== d.ends ? d.endsBy[i] : "", d.notes[i] ? `(${d.notes[i]})` : ""].filter(Boolean).join(" "));
    lines.push(`| ${d.id} | ${esc(d.channel)} | ${esc(d.name)} | ${esc(d.ends)} | ${esc(d.locations)} | ${side(0)} | ${side(1)} | ${esc(d.reason)} |`);
  }
  return `${lines.join("\n")}\n`;
}

function consensusCsv(result) {
  const [a1, a2] = result.authors;
  const extra = [`${a1} 판정`, `${a2} 판정`, `${a1} 출발→도착`, `${a2} 출발→도착`, "불일치"];
  const header = [...BLIND_COLUMNS.map((k) => COL[k]), ...extra];
  const rows = result.consensus.map((r) => [...BLIND_COLUMNS.map((k) => r[k]), r.j1, r.j2, r.e1, r.e2, r.disagree]);
  return toCsv([header, ...rows]);
}

// ── 시트 쓰기 ────────────────────────────────────────────────────────────────
function sheetCsv(rows, columns) {
  return toCsv([columns.map((k) => COL[k]), ...rows.map((r) => columns.map((k) => (k === "locations" ? formatLocations(r.locations) : r[k] || "")))]);
}

function sampleCsv(sample) {
  return toCsv([["순서", "파일", "줄 수", "이 파일에 닿는 후보 행", "다 읽음(작성자 표시)", "덧붙인 행 수", "비고"], ...sample.map((f, i) => [i + 1, f.path, f.lines, f.rows, "", "", ""])]);
}

function countBy(rows, key) {
  const m = {};
  for (const r of rows) m[key(r)] = (m[key(r)] || 0) + 1;
  return m;
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function git(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function writeOnce(file, content, force) {
  if (fs.existsSync(file) && !force) throw new Error(`이미 있다(덮지 않음 — 덮으려면 --force): ${file}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function svPath(batchDir, name) {
  return path.join(batchDir, name, "meta", `${name}_sv.json`);
}

function runSheet(args) {
  for (const need of ["a", "b", "repo", "out"]) if (!args[need]) throw new Error(`--${need} 가 필요하다`);
  if (!args._.length) throw new Error("패키지 이름이 필요하다");
  const out = path.resolve(args.out);
  const toolRoot = path.resolve(__dirname, "..");
  const info = {
    schema: SHEET_SCHEMA,
    generatedAt: new Date().toISOString(),
    tool: { path: "skills/source2block/scripts/code2block-gold.js", commit: git(toolRoot, ["rev-parse", "HEAD"]), dirty: Boolean(git(toolRoot, ["status", "--porcelain", "--", "."])) },
    input: { repo: path.basename(path.resolve(args.repo)), rev: args.rev ? git(args.repo, ["rev-parse", args.rev]) : null, workTree: args.rev ? null : git(args.repo, ["rev-parse", "HEAD"]) },
    sample: { with: Number(args["sample-with"] ?? 3), without: Number(args["sample-without"] ?? 2), seed: args.seed || "code-sv-gold", lines: "30~1200 · 시험 코드(dev-harness · test · selfcheck 등) 제외" },
    packages: {},
  };
  for (const name of args._) {
    const fa = svPath(args.a, name);
    const fb = svPath(args.b, name);
    const svA = JSON.parse(fs.readFileSync(fa, "utf8"));
    const svB = JSON.parse(fs.readFileSync(fb, "utf8"));
    if (svA.input.path !== svB.input.path) throw new Error(`${name}: A·B 입력이 다르다(${svA.input.path} · ${svB.input.path})`);
    const files = readPackageFiles(args.repo, svA.input.path, args.rev);
    const rows = annotateRows(buildCandidates(svA, svB), files);
    const blockPaths = [...new Set([...svA.blocks, ...svB.blocks].map((b) => b.path))].sort(byText);
    const sample = pickSample(blockPaths, files, rows, { with: info.sample.with, without: info.sample.without, seed: info.sample.seed });
    writeOnce(path.join(out, "작성자용", `${name}-시트.csv`), sheetCsv(rows, BLIND_COLUMNS), args.force);
    writeOnce(path.join(out, "작성자용", `${name}-표본파일.csv`), sampleCsv(sample), args.force);
    writeOnce(path.join(out, "관리자용-원본", `${name}-시트-원본.csv`), sheetCsv(rows, FULL_COLUMNS), args.force);
    const src = (r) => (r.a === "아이템" && r.b === "아이템" ? "A·B 아이템" : r.a === "아이템" ? "A 만 아이템" : r.b === "아이템" ? "B 만 아이템" : "짝 없음만");
    info.packages[name] = {
      input: svA.input.path,
      rows: rows.length,
      byChannel: countBy(rows, (r) => r.channel),
      byKind: countBy(rows, (r) => r.kind),
      bySource: countBy(rows, src),
      testCodeRows: rows.filter((r) => r.locations.length && r.locations.every((l) => NOT_PRODUCT.test(l.path))).length,
      structures: { A: { file: path.relative(out, fa).split(path.sep).join("/"), sha256: sha256File(fa) }, B: { file: path.relative(out, fb).split(path.sep).join("/"), sha256: sha256File(fb) } },
      sample: sample.map((f) => ({ path: f.path, lines: f.lines, rows: f.rows })),
      sampleLines: sample.reduce((n, f) => n + f.lines, 0),
    };
    console.log(`${name}: 후보 ${rows.length} 행 (${Object.entries(info.packages[name].bySource).map(([k, v]) => `${k} ${v}`).join(" · ")}) · 표본 파일 ${sample.length}개 ${info.packages[name].sampleLines}줄`);
  }
  writeOnce(path.join(out, "관리자용-원본", "시트-정보.json"), `${JSON.stringify(info, null, 2)}\n`, args.force);
  return info;
}

function runImport(args) {
  for (const need of ["sheet", "input", "author", "out"]) if (!args[need]) throw new Error(`--${need} 가 필요하다`);
  const { rows, encoding } = readSheet(args.sheet);
  if (encoding !== "utf-8") console.warn(`알림: ${args.sheet} 를 EUC-KR 로 읽었다(엑셀 「CSV UTF-8」 로 저장하면 이 알림이 없다)`);
  const { gold, warnings, errors } = importRows(rows, { input: args.input, author: args.author, partial: Boolean(args.partial), source: { sheet: path.basename(args.sheet), sha256: sha256File(args.sheet), rows: rows.length } });
  for (const w of warnings) console.warn(`알림: ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`오류: ${e}`);
    throw new Error(`시트 오류 ${errors.length}건 — 정답을 쓰지 않았다`);
  }
  writeOnce(path.resolve(args.out), `${JSON.stringify(gold, null, 2)}\n`, args.force);
  console.log(`정답 ${gold.items.length} 아이템 · 모름 ${gold.unsure.length} · 아님 ${gold.rejected.length} → ${args.out}`);
  return gold;
}

function runAgree(args) {
  for (const need of ["sheet1", "sheet2", "out", "name"]) if (!args[need]) throw new Error(`--${need} 가 필요하다`);
  const authors = args.authors ? args.authors.split(",").map((s) => s.trim()) : ["작성자 1", "작성자 2"];
  const result = agreeRows(readSheet(args.sheet1).rows, readSheet(args.sheet2).rows, { authors });
  const out = path.resolve(args.out);
  const { consensus, ...json } = result;
  writeOnce(path.join(out, `${args.name}-일치도.json`), `${JSON.stringify(json, null, 2)}\n`, args.force);
  writeOnce(path.join(out, `${args.name}-일치도.md`), agreementMarkdown(result, args.name), args.force);
  writeOnce(path.join(out, `${args.name}-합의시트.csv`), consensusCsv(result), args.force);
  console.log(`kappa ${result.kappa.kappa} · 이분 kappa ${result.kappaBinary.kappa} · 불일치 ${result.disagreements.length}건 → ${out}`);
  return result;
}

function runEvaluate(args) {
  for (const need of ["structure", "gold"]) if (!args[need]) throw new Error(`--${need} 가 필요하다`);
  const structure = JSON.parse(fs.readFileSync(args.structure, "utf8"));
  const gold = JSON.parse(fs.readFileSync(args.gold, "utf8"));
  // 표본파일.csv 는 시트와 다른 꼴 — 「파일」 칸만 읽는다
  let files = null;
  if (args.sample) {
    const [header, ...rows] = parseCsv(decodeSheet(fs.readFileSync(args.sample)).text);
    const col = header.map((h) => h.trim()).indexOf("파일");
    if (col < 0) throw new Error(`${args.sample}: 「파일」 칸이 없다`);
    files = rows.map((r) => (r[col] || "").trim()).filter(Boolean);
  }
  const result = evaluateStructure(structure, gold, files ? { files } : {});
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (args.out) writeOnce(path.resolve(args.out), text, args.force);
  const c = (v) => (v === null ? "—" : v);
  console.log(`인터페이스 P ${c(result.interfaces.precision)} R ${c(result.interfaces.recall)} F1 ${c(result.interfaces.f1)} · 아이템 P ${c(result.items.precision)} R ${c(result.items.recall)} F1 ${c(result.items.f1)} · 오탐 ${result.falsePositives.length} · 미탐 ${result.falseNegatives.length}`);
  return result;
}

function parseArgs(argv) {
  const a = { _: [] };
  const flags = new Set(["partial", "force"]);
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x.startsWith("--")) {
      const k = x.slice(2);
      if (flags.has(k)) a[k] = true;
      else a[k] = argv[++i];
    } else a._.push(x);
  }
  return a;
}

function main(argv) {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  const run = { sheet: runSheet, import: runImport, agree: runAgree, evaluate: runEvaluate }[command];
  if (!run) throw new Error("명령: sheet · import · agree · evaluate (머리말 참고)");
  return run(args);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { toCsv, parseCsv, decodeSheet, sheetObjects, buildCandidates, annotateRows, pickSample, importRows, agreeRows, cohenKappa, normJudge, normEnd, parseLocations, sheetCsv, consensusCsv, agreementMarkdown, BLIND_COLUMNS, FULL_COLUMNS, COL, KIND };
