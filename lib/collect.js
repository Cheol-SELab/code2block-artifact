"use strict";

const fs = require("fs");
const path = require("path");

/*----------------------------------------------------------------------------+-
[code2block/collect] 입력 폴더의 소스 파일 목록 — 파일 1개 = 블록 1개
-+----------------------------------------------------------------------------+-
- 기능
  * 입력 폴더 아래 소스 파일과 폴더를 입력 폴더 기준 상대 경로(posix)로, 정렬해서 돌려준다.
- 원칙
  * 같은 폴더면 언제나 같은 목록이 나와야 한다(구조층은 결정적이다).
  * 테스트·생성물·설정·타입 선언·도구 폴더는 뺀다(계획서 §3.2 의 참고 기준).
- 설계 문서: packages/selab-block-editor/docs/work/source-code2block-plan-20261029.md §4 · §4.2
-+----------------------------------------------------------------------------*/

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

const EXCLUDED_DIRS = new Set([
  "node_modules", "dist", "out", "build", "coverage", "vendor",
  "test", "tests", "__tests__", "__mocks__", "fixtures", "test-results",
  "scripts", "docs",
]);

const EXCLUDED_FILES = [
  { reason: "test", re: /\.(test|spec)\.[cm]?[jt]sx?$/ },
  { reason: "typeDeclaration", re: /\.d\.ts$/ },
  { reason: "bundle", re: /\.(iife|min)\.js$/ },
  { reason: "toolConfig", re: /(^|\/)[^/]*\.config\.[cm]?[jt]s$/ },
  { reason: "toolConfig", re: /(^|\/)(jest|eslint|webpack|vite|esbuild|rollup)\.[^/]*\.[cm]?[jt]s$/ },
];
// 뺀 폴더 안의 소스 파일 수는 센다(「조용히 버리지 않는다」, 2026-11-16) — 단 아래는 크기 때문에 안을 세지 않고 폴더만 적는다.
const UNCOUNTED_DIRS = new Set(["node_modules", "vendor"]);

// 번들 산출물처럼 거대한 파일은 소스가 아니다
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function byName(a, b) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

const isSource = (name) => SOURCE_EXTENSIONS.some((ext) => name.endsWith(ext));

// 뺀 폴더 안의 소스 확장자 파일 수(그 안의 node_modules·점 폴더는 건너뛴다).
function countSources(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!UNCOUNTED_DIRS.has(entry.name) && !entry.name.startsWith(".")) n += countSources(path.join(dir, entry.name));
    } else if (entry.isFile() && isSource(entry.name)) n++;
  }
  return n;
}

// 입력 폴더 아래 소스 파일·폴더 목록과, 뺀 것의 기록(excluded)을 리턴한다.
// excluded = { files: { <사유>: 수 }, dirs: [{ path, reason, sourceFiles|null }], total } — 사유: test · typeDeclaration · bundle · toolConfig · tooLarge,
// 폴더 사유: excludedName(tests·dist 등 이름 규칙) · hidden(점 폴더) · 안을 세지 않은 폴더(node_modules·vendor·.git)는 sourceFiles=null, 소스가 0개인 폴더는 적지 않는다.
function collectSources(inputDir) {
  const files = [];
  const excludedFiles = {};
  const excludedDirs = [];
  const relOf = (abs) => path.relative(inputDir, abs).split(path.sep).join("/");
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort(byName);
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const hidden = entry.name.startsWith(".");
        if (EXCLUDED_DIRS.has(entry.name) || hidden) {
          // 안을 세지 않는 폴더(node_modules·vendor·.git)는 sourceFiles=null 로 적고, 센 결과가 0 인 폴더는 적지 않는다(잡음)
          const counted = !UNCOUNTED_DIRS.has(entry.name) && entry.name !== ".git";
          const sourceFiles = counted ? countSources(abs) : null;
          if (sourceFiles !== 0) excludedDirs.push({ path: relOf(abs), reason: hidden ? "hidden" : "excludedName", sourceFiles });
          continue;
        }
        walk(abs);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = relOf(abs);
      if (!isSource(rel)) continue;
      const hit = EXCLUDED_FILES.find((x) => x.re.test(rel));
      const reason = hit ? hit.reason : fs.statSync(abs).size > MAX_FILE_BYTES ? "tooLarge" : null;
      if (reason) {
        excludedFiles[reason] = (excludedFiles[reason] || 0) + 1;
        continue;
      }
      files.push(rel);
    }
  };
  walk(inputDir);
  files.sort();
  const total = Object.values(excludedFiles).reduce((a, b) => a + b, 0) + excludedDirs.reduce((a, d) => a + (d.sourceFiles || 0), 0);
  const excluded = { files: Object.fromEntries(Object.entries(excludedFiles).sort()), dirs: excludedDirs, total };
  const folders = new Set();
  for (const file of files) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
  }
  return { files, folders: [...folders].sort(), excluded };
}

module.exports = { collectSources, SOURCE_EXTENSIONS };
