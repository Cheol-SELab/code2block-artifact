"use strict";

const fs = require("fs");
const path = require("path");
const { stripComments } = require("./extractJs");

/*----------------------------------------------------------------------------+-
[code2block/workspace] 입력 폴더 바깥 정보 — 워크스페이스 패키지 · 별칭(paths)
-+----------------------------------------------------------------------------+-
- 기능
  * 저장소 루트(pnpm-workspace.yaml 또는 package.json workspaces)를 찾고 패키지 이름 → 경로를 모은다.
  * 입력 폴더의 jsconfig/tsconfig `compilerOptions.paths` 접두사(예: `@/`)를 읽는다.
- 왜
  * 「입력 폴더 밖 패키지에 대한 의존」과 「다른 패키지가 등록한 명령」을 외부 블록으로
    판정하려면 저장소에 어떤 패키지가 있는지 알아야 한다(계획서 결정 M2).
-+----------------------------------------------------------------------------*/

function readJson(file) {
  try {
    const text = stripComments(fs.readFileSync(file, "utf8")).replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// 입력 폴더에서 위로 올라가며 워크스페이스 루트를 리턴한다. 없으면 null.
function findRepoRoot(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    const pkg = readJson(path.join(dir, "package.json"));
    if (pkg && pkg.workspaces) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function expandPattern(root, pattern) {
  const clean = pattern.replace(/^\.\//, "").replace(/\/$/, "");
  if (!clean.endsWith("/*")) return [path.join(root, clean)];
  const base = path.join(root, clean.slice(0, -2));
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base)
    .map((name) => path.join(base, name))
    .filter((p) => fs.statSync(p).isDirectory());
}

function readWorkspacePatterns(root) {
  const yaml = path.join(root, "pnpm-workspace.yaml");
  if (!fs.existsSync(yaml)) {
    const ws = (readJson(path.join(root, "package.json")) || {}).workspaces;
    return Array.isArray(ws) ? ws : (ws && ws.packages) || [];
  }
  const patterns = [];
  let inPackages = false;
  for (const line of fs.readFileSync(yaml, "utf8").split("\n")) {
    if (/^packages\s*:/.test(line)) {
      inPackages = true;
      continue;
    }
    if (inPackages && /^\S/.test(line)) inPackages = false;
    const m = inPackages && line.match(/^\s*-\s*['"]?([^'"#]+?)['"]?\s*$/);
    if (m) patterns.push(m[1]);
  }
  return patterns;
}

// 워크스페이스 패키지 이름 → 절대 경로 Map 을 리턴한다(이름순).
function listWorkspacePackages(root) {
  const map = new Map();
  if (!root) return map;
  for (const pattern of readWorkspacePatterns(root)) {
    if (pattern.startsWith("!")) continue;
    for (const dir of expandPattern(root, pattern)) {
      const name = (readJson(path.join(dir, "package.json")) || {}).name;
      if (name && !map.has(name)) map.set(name, dir);
    }
  }
  return new Map([...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

// 입력 폴더의 paths 별칭 접두사 목록을 리턴한다. 이 접두사의 import 는 폴더 안 import 로 본다.
function readAliasPrefixes(inputDir) {
  const prefixes = new Set();
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    const paths = ((readJson(path.join(inputDir, name)) || {}).compilerOptions || {}).paths;
    if (!paths) continue;
    for (const key of Object.keys(paths)) prefixes.add(key.replace(/\*$/, ""));
  }
  return [...prefixes].filter(Boolean).sort();
}

module.exports = { findRepoRoot, listWorkspacePackages, readAliasPrefixes };
