"use strict";

/*----------------------------------------------------------------------------+-
[code2block/lang] 출력 언어 — 그림·뷰 파일에 사람이 읽도록 쓰는 문구를 한국어(기본) 또는 영어로 고른다
-+----------------------------------------------------------------------------+-
- 왜(2026-11-20): 영문 그림이 필요한 곳(논문 등)에 쓸 산출물을 만들 때 머리말 줄 · 상자 아래 줄 · 이름 라벨 · 외부 블록 이름 ·
  AI 라벨이 한국어로만 나왔다.
- 고르기: 환경 변수 SELAB_C2B_LANG(ko | en). 실행기 `--lang en` 이 이 값을 세운다. 값이 없으면 ko — 기존 출력은 그대로다.
- 범위: 사람이 읽는 문구만. 구조층의 채널 이름(자료 키) · 기록의 오류 문장 · 로그는 바꾸지 않는다.
  외부 블록 이름(「VS Code 호스트」 등)은 그림에 나오는 이름이라 바꾼다 — 그래서 en 산출물의 구조 지문은 ko 것과 다르다(서로 대조하지 않는다).
- 쓰는 법: L("한국어", "English") — 부를 때마다 지금 언어를 읽는다(모듈을 불러온 뒤 언어를 세워도 된다).
-+----------------------------------------------------------------------------*/

const LANGS = ["ko", "en"];

function getLang() {
  const v = String(process.env.SELAB_C2B_LANG || "ko").toLowerCase();
  return LANGS.includes(v) ? v : "ko";
}

function setLang(lang) {
  if (!LANGS.includes(lang)) throw new Error(`알 수 없는 출력 언어: ${lang} — 있는 것: ${LANGS.join(", ")}`);
  process.env.SELAB_C2B_LANG = lang;
}

const L = (ko, en) => (getLang() === "en" ? en : ko);

module.exports = { L, getLang, setLang, LANGS };
