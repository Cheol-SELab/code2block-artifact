"use strict";

/*----------------------------------------------------------------------------+-
[code2block/profiles] 통신 방식 묶음(프로파일) 고르기 — 계획서 §4.0 P6 · 결정 D16(2026-11-17)
-+----------------------------------------------------------------------------+-
- 핵심(추출 틀 · 구조층 · 렌더 · 검증)은 통신 방식에 중립이고, 무엇이 보내기·받기·짝 키인지는 묶음이 정한다.
- 지금 묶음은 vscode-extension 하나다. 새 통신 방식은 같은 꼴의 파일을 이 폴더에 더하고 PROFILES 에 이름을 올린다.
- 고르기: active() = 기본 묶음. get(name) = 이름으로(없으면 멈춘다 — 조용히 기본으로 넘어가지 않는다).
-+----------------------------------------------------------------------------*/

const PROFILES = {
  "vscode-extension": () => require("./vscode-extension"),
};
const DEFAULT_PROFILE = "vscode-extension";

function get(name = DEFAULT_PROFILE) {
  const load = PROFILES[name];
  if (!load) throw new Error(`알 수 없는 통신 방식 묶음: ${name} — 있는 것: ${Object.keys(PROFILES).join(", ")}`);
  return load();
}

const active = () => get(DEFAULT_PROFILE);

module.exports = { get, active, DEFAULT_PROFILE, PROFILES: Object.keys(PROFILES) };
