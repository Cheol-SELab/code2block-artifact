"use strict";

/*----------------------------------------------------------------------------+-
[code2block/extractTs] JS/TS 파일 한 개의 사실 — 구문 트리(tree-sitter) 판, 비교군 B
-+----------------------------------------------------------------------------+-
- 계약
  * extractFacts(src, { file }) 는 정규식 판(extractJs.js, 비교군 A)과 **같은 모양**을 돌려준다 —
    imports(+names) · sends · receives · receivesMessages · commandsRegistered · commandConstants ·
    commandsExecuted · hostEvents · globalDefines · globalUses · description. (+ syntaxErrors: 구문 오류 노드 수, 구조층은 쓰지 않는다)
  * 더하는 칸 하나: embeddedWebview { sends, receives, receivesMessages } — 문자열에 심은 웹뷰 스크립트의 송수신(P4).
    구조층은 이 칸이 있으면 그 사실을 담은 파일과 무관하게 웹뷰 쪽으로 짝짓는다. A 는 이 칸을 내지 않는다.
  * 짝짓기·관계도·렌더는 그대로다 — 이 파일은 「무엇을 사실로 보나」만 바꾼다.
  * file 은 문법을 고르는 데만 쓴다(.ts → typescript · .tsx → tsx · 나머지 → javascript). loadParsers() 를 먼저 await 해야 한다.
- A(정규식)와 다른 점 — 하나하나가 비교 실험의 변수다
  * 주석·문자열 속 코드는 사실이 아니다(구문 트리에서 문자열은 잎이다). A 는 주석만 지우고 문자열 속은 그대로 훑었다.
  * 호출은 호출 노드로 본다 — `panel.webview?.postMessage?.({ type })` 같은 옵셔널 체이닝 호출도 송신이다.
  * 수신은 **메시지 처리 함수가 받은 값**의 `.type` 비교(=== == !== !=, 양쪽 어느 쪽이든)와 `switch (….type)` 의 case 만 센다.
    메시지 처리 함수 = ① onDidReceiveMessage · onMessage · addEventListener('message') · `.onmessage =` 에 넘긴 함수
    ② 이름이 handle/on/process/dispatch/route/receive/parse/validate/normalize 로 시작하고 Message 가 든 함수의 첫 인자,
       그리고 이름이 message · msg · raw · rawMessage · incoming… 인 매개변수(이 저장소들의 관례 — 2026-11-16 실측).
       단 보내는 함수(post·send·request·emit·watch·notify·forward 로 시작하는 이름)의 매개변수는 뺀다.
    ③ 같은 파일 안에서 메시지 값을 인자로 넘겨받는 함수.
    메시지 값 = 위 인자, 그 `.data` · `.message`, 해석 함수(parse·normalize·validate…)에 넣어 받은 결과, 그것을 담은 변수
    (`const m = (e && e.data) || {}` · `const { data } = e` · `const parsed = parseWebviewMessage(raw)`).
    수신 꼴에는 `[…].includes(m.type)` · `상수Set.has(m.type)` 도 든다(같은 파일 상수).
    `const { type } = message` 로 꺼낸 type 도 본다. A 는 파일 어디든 `.type === '문자열'`·`case '문자열':` 이면 수신으로 셌다.
  * 명령 등록·호출의 첫 인자가 같은 파일 상수면 문자열로 푼다 — `registerCommand(K.start)`(`const K = { start: 'a.b.c' }`).
    못 풀면 A 와 같이 상수 후보(commandConstants)로 넘긴다.
  * 명령 등록 래퍼와 다른 파일 상수(2026-11-16) — 매개변수를 그대로 registerCommand 첫 인자로 넘기는 같은 파일 함수
    (`registerOnce(ctx, commands, ID, cb)`)를 부른 곳도 등록으로 본다. 인자가 상대 경로에서 가져온 상수(`import { K } from './ids'`
    의 `K.start` · `K`)면 commandRefs { source, name, line } 로 내고, 내보낸 명령 ID 상수는 exportedCommandIds { name, value, line } 로 낸다.
    둘 다 있을 때만 싣는 칸이며, 구조층(structure.js withCommandRefs)이 한 단계만 따라가 등록 사실로 더한다. A·B0 는 내지 않는다.
  * 송신 인자가 `Object.assign(…)` 이면 인자 가운데 객체 리터럴의 type 을 본다(같은 파일 데이터 흐름의 한 꼴).
  * 공개 예제(microsoft/vscode-extension-samples) 외부 검증에서 나온 규칙(2026-11-16):
    - 메시지 구분 키는 type 과 command(`postMessage({ command: 'alert' })` · `switch (message.command)`). B0 는 type 만.
    - 송신 래퍼 — 같은 파일 함수의 매개변수가 송신 객체의 type 칸이 되면(`postMessage(panel, type, body) { …postMessage({ type, body }) }`)
      그 함수를 부른 곳의 해당 인자가 송신이다. 첫 인자가 문자열일 뿐인 호출(sendRequest('imm/…'))은 송신이 아니다.
    - `await this.f<T>(…)` — TS 문법이 함수 칸을 await 식으로 읽는 호출도 이름을 본다(파서 쪽 보정이라 B0 에도 적용).
  * VS Code 이벤트 · 전역 이름 공간은 같은 뜻을 구문 트리로 찾는다(문자열 속은 빠진다).
- 절제(ablation) 변형 B0 — extractFacts(src, { file, rules: false }) · 추출기 이름 `tree-sitter-parser`(2026-11-16)
  * 목적: B 의 개선을 「파서 교체」와 「추가 규칙」으로 가른다. B0 는 파서만 바꾸고 추가 규칙을 끈다.
  * 끄는 규칙(B0 는 A 와 같은 뜻으로 센다)
    (a) 수신 — 메시지 처리 함수 판정 없음. 파일 어디든 `X.type`(===·==·!==·!=, 어느 쪽이든)과 문자열 비교, 그리고 모든 `case '문자열':` 이 수신.
        includes/has · 꺼낸 type(`const { type } = m`) 은 보지 않는다. receivesMessages 는 A 처럼 등록
        (onDidReceiveMessage 이름 · addEventListener('message') · `.onmessage =`)이 있는 파일만 true.
        (A 의 정규식은 `.type ===/==` 왼쪽 꼴만 본다 — `!==`·`!=`·오른쪽 꼴은 B0 가 더 센다. 과제 정의를 따랐다.)
    (b) 명령 — 같은 파일 상수 해석 없음. 첫 인자가 문자열 리터럴인 등록·호출만 값으로 잡고, 문자열이 아닌 등록이 있으면
        파일 안 명령 꼴 상수 전부를 commandConstants 후보로 낸다(A 와 같다).
    (c) 문자열에 심은 웹뷰 스크립트 재파싱(embeddedWebview) 없음.
  * 남는 것(파서 효과): 주석·문자열 속 코드 제외 · 옵셔널 체이닝 호출 인식 · 노드 시작 줄 번호 · 전역 별칭(호출식은 별칭 아님).
  * 기본값(rules 생략 = true)과 이름 `tree-sitter` 의 동작은 그대로다.
-+----------------------------------------------------------------------------*/

const ts = require("./treeSitter");
const { headerDescription } = require("./extractJs");

const NAME = /^[\w@$:./-]+$/;
const CMD_ID = /^[A-Za-z][\w-]*(?:\.[\w-]+){2,}$/;
// VS Code 확장 전용 값은 통신 방식 묶음에서 읽는다(계획서 §4.0 P6·P7, lib/profiles/vscode-extension.js)
const PROFILE = require("./profiles").active();
const SEND_CALLEE = PROFILE.extract.sendCallee;
const HANDLER_REGISTER = PROFILE.extract.handlerRegister;
const HANDLER_NAME = PROFILE.conventions.handlerName;
// 메시지를 받는 매개변수 이름 — 이 저장소들의 관례(handleMutation(message) · handleMessage(raw) · dispatch(message)). 2026-11-16 실측으로 넣었다.
const MESSAGE_PARAM = PROFILE.conventions.messageParam;
// 메시지 값을 받아 메시지(또는 그것을 담은 결과)를 돌려주는 함수 — parseWebviewMessage(raw) · normalize(message)
// 보내는 함수 — 매개변수가 message 여도 받은 메시지가 아니다(post(message) · request(message) · watchNavigationRequest(message), 2026-11-16 실측)
const OUTGOING_FN = PROFILE.conventions.outgoingFn;
const MESSAGE_TRANSFORM = PROFILE.conventions.messageTransform;
const HOST_NS = PROFILE.extract.hostNamespaces;
const HOST_EVENT = PROFILE.extract.hostEvent;
const FUNCTION_TYPES = new Set(["function_declaration", "function_expression", "function", "arrow_function", "method_definition", "generator_function_declaration", "generator_function"]);
const COMPARE_OPS = new Set(["===", "==", "!==", "!="]);
const GLOBAL_ROOTS = new Set(["window", "globalThis"]);
// 메시지 종류를 담는 키(규칙) — type 이 이 저장소들의 관례, command 는 VS Code 공식 웹뷰 예제의 관례
// (`postMessage({ command: 'alert' })` · `switch (message.command)`, 2026-11-16 공개 예제 외부 검증). B0·A 는 type 만 본다.
const MESSAGE_KEYS = PROFILE.extract.messageKeys;

const lineOf = (node) => node.startPosition.row + 1;
const byValue = (a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0);

// 문자열 노드의 값 — 따옴표 문자열과 ${} 없는 템플릿 문자열만. 아니면 null.
function stringValue(node) {
  if (!node) return null;
  if (node.type === "string") return node.text.slice(1, -1);
  if (node.type === "template_string") {
    if (node.namedChildren.some((c) => c.type === "template_substitution")) return null;
    return node.text.slice(1, -1);
  }
  return null;
}

// 괄호를 벗긴다.
// 괄호와 TypeScript 형 단언을 벗긴다 — (x) · x as T · x satisfies T · x! · <T>x 는 값으로는 x 다.
// 형 단언을 벗기지 않으면 `const data = event.data as Msg` 에서 메시지 값 추적이 끊긴다(2026-11-16 selab-ide 일반화 실측).
const TS_WRAPPERS = new Set(["as_expression", "satisfies_expression", "non_null_expression"]);
function unwrap(node) {
  let n = node;
  for (;;) {
    if (!n) return n;
    if (n.type === "parenthesized_expression" || TS_WRAPPERS.has(n.type)) n = n.namedChildren[0];
    else if (n.type === "type_assertion") n = n.namedChildren[n.namedChildren.length - 1];
    else return n;
  }
}

// 호출 대상의 마지막 이름 — foo() → foo · a.b?.c() → c
function calleeName(call) {
  let fn = call.childForFieldName("function");
  // TS 문법은 `await this.f<T>(…)` 를 함수 칸이 await 식인 호출로 읽는다 — 안쪽 이름을 본다(2026-11-16 공개 예제 외부 검증)
  if (fn && fn.type === "await_expression") fn = fn.namedChildren[0];
  if (!fn) return null;
  if (fn.type === "identifier") return fn.text;
  if (fn.type === "member_expression") return fn.childForFieldName("property")?.text ?? null;
  return null;
}

function firstArg(call) {
  const args = call.childForFieldName("arguments");
  return args ? args.namedChildren[0] || null : null;
}

function argList(call) {
  const args = call.childForFieldName("arguments");
  return args ? args.namedChildren : [];
}

// 함수의 매개변수 이름 목록(구조 분해·나머지는 null 자리).
function paramNames(fn) {
  const single = fn.childForFieldName("parameter");
  if (single) return [single.type === "identifier" ? single.text : null];
  const params = fn.childForFieldName("parameters");
  if (!params) return [];
  return params.namedChildren.map((p) => {
    if (p.type === "identifier") return p.text;
    if (p.type === "required_parameter" || p.type === "optional_parameter") {
      const pat = p.childForFieldName("pattern");
      return pat && pat.type === "identifier" ? pat.text : null;
    }
    if (p.type === "assignment_pattern") {
      const left = p.childForFieldName("left");
      return left && left.type === "identifier" ? left.text : null;
    }
    return null;
  });
}

// 함수 노드의 이름 — 선언·메서드·변수/속성에 담은 함수.
function functionName(fn) {
  const own = fn.childForFieldName("name");
  if (own && (fn.type === "function_declaration" || fn.type === "method_definition" || fn.type === "generator_function_declaration" || fn.type === "function_expression")) return own.text;
  const parent = fn.parent;
  if (!parent) return null;
  if (parent.type === "variable_declarator") return parent.childForFieldName("name")?.text ?? null;
  if (parent.type === "pair") return stringValue(parent.childForFieldName("key")) ?? parent.childForFieldName("key")?.text ?? null;
  if (parent.type === "assignment_expression") {
    const left = parent.childForFieldName("left");
    if (left?.type === "identifier") return left.text;
    if (left?.type === "member_expression") return left.childForFieldName("property")?.text ?? null;
  }
  if (parent.type === "public_field_definition" || parent.type === "field_definition") return parent.childForFieldName("name")?.text ?? parent.childForFieldName("property")?.text ?? null;
  return null;
}

// 구문 트리를 한 번 훑어 종류별 노드를 모은다.
function gather(root) {
  const by = new Map();
  const cursor = root.walk();
  let descend = true;
  for (;;) {
    if (descend) {
      const node = cursor.currentNode;
      if (node.isNamed) {
        if (!by.has(node.type)) by.set(node.type, []);
        by.get(node.type).push(node);
      }
      if (cursor.gotoFirstChild()) continue;
    }
    if (cursor.gotoNextSibling()) {
      descend = true;
      continue;
    }
    if (!cursor.gotoParent()) break;
    descend = false;
  }
  cursor.delete();
  const get = (...types) => types.flatMap((t) => by.get(t) || []);
  return { get, count: (t) => (by.get(t) || []).length };
}

function enclosingFunctions(node) {
  const out = [];
  for (let p = node.parent; p; p = p.parent) if (FUNCTION_TYPES.has(p.type)) out.push(p);
  return out;
}

// ── 가져오기 ──
function importsOf(g, memberProps) {
  const found = [];
  const names = new Map(); // spec → Set
  const addNames = (spec, list) => {
    if (!names.has(spec)) names.set(spec, new Set());
    for (const n of list) names.get(spec).add(n);
  };
  const usesOf = (binding) => [...(memberProps.get(binding) || [])];

  for (const st of g.get("import_statement")) {
    let srcNode = st.childForFieldName("source");
    const req = st.namedChildren.find((c) => c.type === "import_require_clause");
    if (!srcNode && req) srcNode = req.childForFieldName("source") || req.namedChildren.find((c) => c.type === "string");
    const spec = stringValue(srcNode);
    if (spec === null) continue;
    found.push({ value: spec, line: lineOf(st) });
    const clause = st.namedChildren.find((c) => c.type === "import_clause");
    if (req) {
      const id = req.namedChildren.find((c) => c.type === "identifier");
      if (id) addNames(spec, usesOf(id.text));
    }
    if (!clause) continue;
    const list = [];
    for (const c of clause.namedChildren) {
      if (c.type === "identifier") {
        const uses = usesOf(c.text);
        if (uses.length) list.push(...uses);
        else list.push("default");
      } else if (c.type === "namespace_import") {
        const id = c.namedChildren.find((x) => x.type === "identifier");
        if (id) list.push(...usesOf(id.text));
      } else if (c.type === "named_imports") {
        for (const s of c.namedChildren) {
          if (s.type !== "import_specifier") continue;
          const n = s.childForFieldName("name");
          const v = n ? (stringValue(n) ?? n.text) : null;
          if (v && v !== "default") list.push(v);
        }
      }
    }
    addNames(spec, list);
  }
  for (const st of g.get("export_statement")) {
    const spec = stringValue(st.childForFieldName("source"));
    if (spec === null) continue;
    found.push({ value: spec, line: lineOf(st) });
    const list = [];
    for (const c of st.namedChildren) {
      if (c.type === "export_clause") {
        for (const s of c.namedChildren) {
          if (s.type !== "export_specifier") continue;
          const n = s.childForFieldName("name");
          const v = n ? (stringValue(n) ?? n.text) : null;
          if (v && v !== "default") list.push(v);
        }
      } else if (c.type === "namespace_export") {
        const id = c.namedChildren.find((x) => x.type === "identifier");
        if (id) list.push(...usesOf(id.text));
      }
    }
    addNames(spec, list);
  }
  for (const call of g.get("call_expression")) {
    const fn = call.childForFieldName("function");
    if (!fn || !((fn.type === "identifier" && fn.text === "require") || fn.type === "import")) continue;
    const spec = stringValue(firstArg(call));
    if (spec === null) continue;
    found.push({ value: spec, line: lineOf(call) });
    // 묶은 이름: const { a, b: c } = require() · const x = require() · const y = require().p
    let host = call.parent;
    let prop = null;
    if (host && host.type === "member_expression" && host.childForFieldName("object")?.id === call.id) {
      prop = host.childForFieldName("property")?.text ?? null;
      host = host.parent;
    }
    if (!host || host.type !== "variable_declarator") continue;
    const name = host.childForFieldName("name");
    if (prop) addNames(spec, [prop]);
    else if (name?.type === "identifier") addNames(spec, usesOf(name.text));
    else if (name?.type === "object_pattern") {
      const list = [];
      for (const p of name.namedChildren) {
        if (p.type === "shorthand_property_identifier_pattern") list.push(p.text);
        else if (p.type === "pair_pattern") list.push(stringValue(p.childForFieldName("key")) ?? p.childForFieldName("key")?.text);
        else if (p.type === "object_assignment_pattern") list.push(p.childForFieldName("left")?.text);
      }
      addNames(spec, list.filter((n) => n && /^[A-Za-z_$][\w$]*$/.test(n) && n !== "default"));
    }
  }
  found.sort((a, b) => a.line - b.line);
  return found.map((imp) => {
    const n = names.get(imp.value);
    return n && n.size ? { ...imp, names: [...n].sort() } : imp;
  });
}

// ── 같은 파일 상수 ──
// const X = 'a' · const O = { k: 'a', n: { m: 'b' } } — 이름이 한 번만 선언된 것만(같은 이름이 둘이면 풀지 않는다).
function constantsOf(g) {
  const seen = new Map();
  for (const d of g.get("variable_declarator")) {
    const name = d.childForFieldName("name");
    if (!name || name.type !== "identifier") continue;
    const decl = d.parent;
    const isConst = decl && decl.type === "lexical_declaration" && decl.child(0)?.type === "const";
    const value = unwrap(d.childForFieldName("value"));
    seen.set(name.text, seen.has(name.text) ? null : (isConst ? value : null));
  }
  return seen;
}

// 식을 문자열로 푼다 — 문자열 · 상수 이름 · 상수 객체의 속성 사슬(as const · Object.freeze 감싼 것 포함).
function resolveString(node, constants, depth = 0) {
  const n = unwrap(node);
  if (!n || depth > 4) return null;
  const s = stringValue(n);
  if (s !== null) return s;
  if (n.type === "identifier") {
    const v = constants.get(n.text);
    return v ? resolveString(v, constants, depth + 1) : null;
  }
  if (n.type === "member_expression") {
    const obj = resolveObject(n.childForFieldName("object"), constants, depth + 1);
    const key = n.childForFieldName("property")?.text;
    if (!obj || !key) return null;
    for (const p of obj.namedChildren) {
      if (p.type !== "pair") continue;
      const k = p.childForFieldName("key");
      if ((stringValue(k) ?? k?.text) === key) return resolveString(p.childForFieldName("value"), constants, depth + 1);
    }
  }
  return null;
}

function resolveObject(node, constants, depth) {
  let n = unwrap(node);
  if (!n || depth > 4) return null;
  if (n.type === "as_expression" || n.type === "satisfies_expression") n = unwrap(n.namedChildren[0]);
  if (n.type === "call_expression" && n.childForFieldName("function")?.text === "Object.freeze") n = unwrap(firstArg(n));
  if (!n) return null;
  if (n.type === "object") return n;
  if (n.type === "identifier") {
    const v = constants.get(n.text);
    return v ? resolveObject(v, constants, depth + 1) : null;
  }
  if (n.type === "member_expression") {
    const obj = resolveObject(n.childForFieldName("object"), constants, depth + 1);
    const key = n.childForFieldName("property")?.text;
    if (!obj || !key) return null;
    for (const p of obj.namedChildren) {
      if (p.type !== "pair") continue;
      const k = p.childForFieldName("key");
      if ((stringValue(k) ?? k?.text) === key) return resolveObject(p.childForFieldName("value"), constants, depth + 1);
    }
  }
  return null;
}

// 객체 리터럴의 type 값 — { type: 'x' } · { type: K } (K 가 같은 파일 상수 문자열). 없으면 null.
function typeOfObject(obj, constants) {
  for (const p of obj.namedChildren) {
    if (p.type !== "pair") continue;
    const k = p.childForFieldName("key");
    if (!k || k.type !== "property_identifier" || !(constants ? MESSAGE_KEYS.has(k.text) : k.text === "type")) continue;
    const v = constants ? resolveString(p.childForFieldName("value"), constants) : stringValue(p.childForFieldName("value"));
    return v !== null && NAME.test(v) ? v : null;
  }
  return null;
}

// 같은 파일 데이터 흐름(2026-11-16, 규칙) — 송신 인자가 객체 리터럴이 아니어도 같은 파일 안에서 따라가 type 을 찾는다.
//   변수: const msg = { type: 'x' }; post(msg) — 이름이 파일에서 한 번만 선언된 변수(let·var 포함)
//   반환값: post(build()) — 같은 파일 함수 build 의 return { type } (조건식·변수 return 도 따라감, 안쪽 함수의 return 은 제외)
//   조건식: post(c ? { type: 'a' } : { type: 'b' }) · post(a || { type: 'x' })
// 다른 파일의 함수·변수는 따라가지 않는다(파일 하나 단위).
function dataflowOf(g, constants) {
  const declared = new Map(); // 이름 → 값 노드 | null(두 번 이상)
  for (const d of g.get("variable_declarator")) {
    const name = d.childForFieldName("name");
    if (!name || name.type !== "identifier") continue;
    declared.set(name.text, declared.has(name.text) ? null : d.childForFieldName("value"));
  }
  const fnByName = new Map();
  for (const fn of g.get(...FUNCTION_TYPES)) {
    const n = functionName(fn);
    if (!n) continue;
    fnByName.set(n, fnByName.has(n) ? null : fn);
  }
  const returnsOf = (fn) => {
    const body = fn.childForFieldName("body");
    if (!body) return [];
    if (body.type !== "statement_block") return [body]; // 화살표 함수의 식 몸통
    const out = [];
    const walk = (node) => {
      for (const c of node.namedChildren) {
        if (FUNCTION_TYPES.has(c.type) || c.type === "class_declaration" || c.type === "class") continue;
        if (c.type === "return_statement") {
          const v = c.namedChildren[0];
          if (v) out.push(v);
        } else walk(c);
      }
    };
    walk(body);
    return out;
  };
  const typesOf = (node, depth, seen) => {
    const n = unwrap(node);
    if (!n || depth > 6) return [];
    if (n.type === "object") {
      const t = typeOfObject(n, constants);
      return t ? [t] : [];
    }
    if (n.type === "ternary_expression") return [...typesOf(n.childForFieldName("consequence"), depth + 1, seen), ...typesOf(n.childForFieldName("alternative"), depth + 1, seen)];
    if (n.type === "binary_expression" && ["||", "??", "&&"].includes(n.childForFieldName("operator")?.text)) {
      return [...typesOf(n.childForFieldName("left"), depth + 1, seen), ...typesOf(n.childForFieldName("right"), depth + 1, seen)];
    }
    if (n.type === "identifier") {
      const v = declared.get(n.text);
      if (!v || seen.has(`v:${n.text}`)) return [];
      return typesOf(v, depth + 1, new Set([...seen, `v:${n.text}`]));
    }
    // Object.assign({ type: 'x' }, rest) — 인자 가운데 객체 리터럴의 type(2026-11-16, 실측 2건)
    if (n.type === "call_expression" && n.childForFieldName("function")?.text === "Object.assign") {
      return argList(n).flatMap((a) => typesOf(a, depth + 1, seen));
    }
    if (n.type === "call_expression") {
      const name = calleeName(n);
      const fn = name ? fnByName.get(name) : null;
      if (!fn || seen.has(`f:${name}`)) return [];
      const next = new Set([...seen, `f:${name}`]);
      return returnsOf(fn).flatMap((r) => typesOf(r, depth + 1, next));
    }
    return [];
  };
  return (arg) => [...new Set(typesOf(arg, 0, new Set()))];
}

// ── 송신 ──
// flow 가 있으면(규칙 켬) 객체 리터럴이 아닌 인자도 같은 파일 데이터 흐름으로 따라간다.
// 송신 래퍼(규칙) — 같은 파일 함수의 매개변수가 송신 객체의 type 이 되는 꼴:
//   postMessage(panel, type, body) { panel.webview.postMessage({ type, body }) } → this.postMessage(p, 'init', {…}) 은 'init' 송신.
// 매개변수가 type 칸으로 들어가는 것을 보고 정하므로, 첫 인자가 문자열일 뿐인 호출(언어 서버 sendRequest 등)은 송신이 아니다.
function sendWrappersOf(g) {
  const out = new Map(); // 함수 이름 → 매개변수 위치
  for (const call of g.get("call_expression")) {
    const name = calleeName(call);
    if (!name || !SEND_CALLEE.test(name)) continue;
    const arg = unwrap(firstArg(call));
    if (!arg || arg.type !== "object") continue;
    let local = null;
    for (const c of arg.namedChildren) {
      if (c.type === "shorthand_property_identifier" && MESSAGE_KEYS.has(c.text)) local = c.text;
      else if (c.type === "pair") {
        const k = c.childForFieldName("key");
        const v = unwrap(c.childForFieldName("value"));
        if (k && MESSAGE_KEYS.has(k.text) && v && v.type === "identifier") local = v.text;
      }
    }
    if (!local) continue;
    // 안쪽 화살표 함수 안의 송신이면 바깥으로 올라가 그 이름을 매개변수로 가진 함수를 찾는다
    for (let fn = call.parent; fn; fn = fn.parent) {
      if (!FUNCTION_TYPES.has(fn.type)) continue;
      const idx = paramNames(fn).indexOf(local);
      if (idx < 0) continue;
      const fnName = functionName(fn);
      if (fnName) out.set(fnName, idx);
      break;
    }
  }
  return out;
}

function sendsOf(g, flow, constants) {
  const out = [];
  const wrappers = flow ? sendWrappersOf(g) : new Map();
  for (const call of g.get("call_expression")) {
    const wname = calleeName(call);
    if (wname && wrappers.has(wname)) {
      const v = resolveString(argList(call)[wrappers.get(wname)], constants);
      if (v !== null && NAME.test(v)) {
        out.push({ value: v, line: lineOf(call) });
        continue;
      }
    }
    const name = calleeName(call);
    if (!name || !SEND_CALLEE.test(name)) continue;
    const arg = unwrap(firstArg(call));
    if (!arg) continue;
    if (arg.type === "object") {
      const v = typeOfObject(arg, flow ? constants : null);
      if (v !== null) out.push({ value: v, line: lineOf(call) });
      continue;
    }
    if (!flow) continue;
    for (const v of flow(arg)) out.push({ value: v, line: lineOf(call) });
  }
  return out;
}

// ── 수신 ──
function receivesOf(g, constants) {
  const fnByName = new Map(); // 이름 → 함수 노드[]
  for (const fn of g.get(...FUNCTION_TYPES)) {
    const n = functionName(fn);
    if (!n) continue;
    if (!fnByName.has(n)) fnByName.set(n, []);
    fnByName.get(n).push(fn);
  }
  const msgVars = new Map(); // 함수 id → Set(메시지 값 이름)
  const typeVars = new Map(); // 함수 id → Set(꺼낸 type 이름)
  const fnById = new Map();
  let registered = false;
  const mark = (fn, name, into = msgVars) => {
    if (!fn || !name) return false;
    fnById.set(fn.id, fn);
    if (!into.has(fn.id)) into.set(fn.id, new Set());
    const set = into.get(fn.id);
    if (set.has(name)) return false;
    set.add(name);
    return true;
  };
  const markFirstParam = (fn) => mark(fn, paramNames(fn)[0]);
  // 넘긴 값이 함수면 그 함수, 이름(this.x · x · x.bind(this))이면 같은 파일의 그 이름 함수들
  const handlerTargets = (arg) => {
    const a = unwrap(arg);
    if (!a) return [];
    if (FUNCTION_TYPES.has(a.type)) return [a];
    let ref = a;
    if (ref.type === "call_expression" && calleeName(ref) === "bind") ref = ref.childForFieldName("function")?.childForFieldName("object");
    if (!ref) return [];
    const nm = ref.type === "identifier" ? ref.text : ref.type === "member_expression" ? ref.childForFieldName("property")?.text : null;
    return nm ? fnByName.get(nm) || [] : [];
  };

  // ① 등록
  for (const call of g.get("call_expression")) {
    const name = calleeName(call);
    if (!name) continue;
    if (HANDLER_REGISTER.has(name)) {
      registered = true;
      for (const arg of argList(call)) for (const fn of handlerTargets(arg)) markFirstParam(fn);
    } else if (name === "addEventListener" && stringValue(firstArg(call)) === PROFILE.extract.domMessageEvent) {
      registered = true;
      for (const fn of handlerTargets(argList(call)[1])) markFirstParam(fn);
    }
  }
  for (const as of g.get("assignment_expression")) {
    const left = as.childForFieldName("left");
    if (left?.type === "member_expression" && left.childForFieldName("property")?.text === PROFILE.extract.domMessageProperty) {
      registered = true;
      for (const fn of handlerTargets(as.childForFieldName("right"))) markFirstParam(fn);
    }
  }
  // ② 이름 — 처리 함수 이름이면 첫 인자, 아니어도 메시지 관례 이름의 매개변수
  for (const [n, fns] of fnByName) if (HANDLER_NAME.test(n)) for (const fn of fns) markFirstParam(fn);
  for (const fn of g.get(...FUNCTION_TYPES)) {
    if (OUTGOING_FN.test(functionName(fn) || "")) continue;
    for (const p of paramNames(fn)) if (p && MESSAGE_PARAM.test(p)) mark(fn, p);
  }

  // 식이 메시지 값인가 — 메시지 이름 · 그 .data · || && ?? 의 한쪽
  const isMsgName = (node, name) => enclosingFunctions(node).some((fn) => msgVars.get(fn.id)?.has(name));
  const isMsgExpr = (node) => {
    const n = unwrap(node);
    if (!n) return false;
    if (n.type === "identifier") return isMsgName(n, n.text);
    if (n.type === "member_expression") {
      const prop = n.childForFieldName("property")?.text;
      return PROFILE.extract.messageEnvelope.has(prop) && isMsgExpr(n.childForFieldName("object"));
    }
    if (n.type === "call_expression") {
      const name = calleeName(n);
      return !!name && MESSAGE_TRANSFORM.test(name) && argList(n).some((a) => isMsgExpr(a));
    }
    if (n.type === "binary_expression") {
      const op = n.childForFieldName("operator")?.text;
      if (op === "||" || op === "&&" || op === "??") return isMsgExpr(n.childForFieldName("left")) || isMsgExpr(n.childForFieldName("right"));
    }
    if (n.type === "await_expression") return isMsgExpr(n.namedChildren[0]);
    return false;
  };
  const ownerFn = (node) => enclosingFunctions(node)[0] || null;

  // ③ 퍼뜨리기 — 변수에 담기 · 구조 분해 · 같은 파일 함수에 인자로 넘기기. 바뀌지 않을 때까지.
  for (let round = 0; round < 8; round++) {
    let changed = false;
    for (const d of g.get("variable_declarator")) {
      const value = d.childForFieldName("value");
      if (!value || !isMsgExpr(value)) continue;
      const name = d.childForFieldName("name");
      const fn = ownerFn(d);
      if (!fn) continue;
      if (name?.type === "identifier") changed = mark(fn, name.text) || changed;
      else if (name?.type === "object_pattern") {
        for (const p of name.namedChildren) {
          const key = p.type === "shorthand_property_identifier_pattern" ? p.text : p.type === "pair_pattern" ? p.childForFieldName("key")?.text : null;
          const local = p.type === "shorthand_property_identifier_pattern" ? p.text : p.type === "pair_pattern" ? p.childForFieldName("value")?.text : null;
          if (MESSAGE_KEYS.has(key) && local) changed = mark(fn, local, typeVars) || changed;
          if (key === "data" && local) changed = mark(fn, local) || changed;
        }
      }
    }
    for (const call of g.get("call_expression")) {
      const name = calleeName(call);
      if (!name || !fnByName.has(name)) continue;
      const args = argList(call);
      args.forEach((arg, i) => {
        if (!isMsgExpr(arg)) return;
        for (const fn of fnByName.get(name)) changed = mark(fn, paramNames(fn)[i]) || changed;
      });
    }
    if (!changed) break;
  }

  // 수신 꼴 — (메시지 값).type 과 문자열 비교 · switch ((메시지 값).type) · 꺼낸 type 비교·switch
  const isTypeOfMsg = (node) => {
    const n = unwrap(node);
    if (!n) return false;
    if (n.type === "member_expression") return MESSAGE_KEYS.has(n.childForFieldName("property")?.text) && isMsgExpr(n.childForFieldName("object"));
    if (n.type === "identifier") return enclosingFunctions(n).some((fn) => typeVars.get(fn.id)?.has(n.text));
    return false;
  };
  const out = [];
  for (const b of g.get("binary_expression")) {
    if (!COMPARE_OPS.has(b.childForFieldName("operator")?.text)) continue;
    const l = b.childForFieldName("left");
    const r = b.childForFieldName("right");
    for (const [side, other] of [[l, r], [r, l]]) {
      const v = stringValue(unwrap(other));
      if (v !== null && NAME.test(v) && isTypeOfMsg(side)) {
        out.push({ value: v, line: lineOf(b) });
        break;
      }
    }
  }
  // [..문자열].includes(타입) · 상수배열.includes(타입) · 상수Set.has(타입)
  const listStrings = (node) => {
    let n = unwrap(node);
    if (n?.type === "identifier") n = unwrap(constants.get(n.text));
    if (n?.type === "new_expression" && n.childForFieldName("constructor")?.text === "Set") n = unwrap(argList(n)[0]);
    if (n?.type === "call_expression" && n.childForFieldName("function")?.text === "Object.freeze") n = unwrap(firstArg(n));
    if (n?.type !== "array") return null;
    const vals = n.namedChildren.map((c) => stringValue(c));
    return vals.every((v) => v !== null) ? vals : null;
  };
  for (const call of g.get("call_expression")) {
    const name = calleeName(call);
    if (name !== "includes" && name !== "has") continue;
    const arg = firstArg(call);
    if (!arg || !isTypeOfMsg(arg)) continue;
    const vals = listStrings(call.childForFieldName("function")?.childForFieldName("object"));
    if (vals) for (const v of vals) if (NAME.test(v)) out.push({ value: v, line: lineOf(call) });
  }
  for (const sw of g.get("switch_statement")) {
    if (!isTypeOfMsg(sw.childForFieldName("value"))) continue;
    for (const c of sw.childForFieldName("body")?.namedChildren || []) {
      if (c.type !== "switch_case") continue;
      const v = stringValue(c.childForFieldName("value"));
      if (v !== null && NAME.test(v)) out.push({ value: v, line: lineOf(c) });
    }
  }
  out.sort((a, b) => a.line - b.line);
  const anyHandler = registered || msgVars.size > 0;
  return { receives: out, receivesMessages: anyHandler };
}

// ── 수신(B0, 규칙 끔) ──
// A 와 같은 뜻: 파일 어디든 `….type` 과 문자열 비교 · 모든 `case '문자열':`. 문맥은 등록이 있는지만.
function receivesPlainOf(g) {
  const out = [];
  const isTypeMember = (node) => {
    const n = unwrap(node);
    return n?.type === "member_expression" && n.childForFieldName("property")?.text === "type";
  };
  for (const b of g.get("binary_expression")) {
    if (!COMPARE_OPS.has(b.childForFieldName("operator")?.text)) continue;
    const l = b.childForFieldName("left");
    const r = b.childForFieldName("right");
    for (const [side, other] of [[l, r], [r, l]]) {
      const v = stringValue(unwrap(other));
      if (v !== null && NAME.test(v) && isTypeMember(side)) {
        out.push({ value: v, line: lineOf(b) });
        break;
      }
    }
  }
  for (const c of g.get("switch_case")) {
    const v = stringValue(c.childForFieldName("value"));
    if (v !== null && NAME.test(v)) out.push({ value: v, line: lineOf(c) });
  }
  out.sort((a, b) => a.line - b.line);
  let registered = g.get("identifier", "property_identifier").some((n) => n.text === "onDidReceiveMessage");
  if (!registered) registered = g.get("call_expression").some((call) => calleeName(call) === "addEventListener" && stringValue(firstArg(call)) === PROFILE.extract.domMessageEvent);
  if (!registered) {
    registered = g.get("assignment_expression").some((as) => {
      const left = as.childForFieldName("left");
      return left?.type === "member_expression" && left.childForFieldName("property")?.text === PROFILE.extract.domMessageProperty;
    });
  }
  return { receives: out, receivesMessages: registered };
}

// ── 명령 ──
// constants 가 빈 Map 이면(B0) 문자열 리터럴만 값으로 잡는다.
// 상대 경로로 가져온 이름 — 지역 이름 → { source, name }(import { A } · import { A as B } from './x').
function importedNamesOf(g) {
  const out = new Map();
  for (const st of g.get("import_statement")) {
    const spec = stringValue(st.childForFieldName("source"));
    if (spec === null || !spec.startsWith(".")) continue;
    const clause = st.namedChildren.find((c) => c.type === "import_clause");
    const named = clause && clause.namedChildren.find((c) => c.type === "named_imports");
    if (!named) continue;
    for (const s of named.namedChildren) {
      if (s.type !== "import_specifier") continue;
      const n = s.childForFieldName("name");
      const alias = s.childForFieldName("alias");
      if (n) out.set((alias || n).text, { source: spec, name: n.text });
    }
  }
  return out;
}

// 내보낸 명령 ID 상수 — export const X = 'a.b.c' → X · export const X = { k: 'a.b.c' } → X.k(as const · Object.freeze 포함).
// 다른 파일이 X.k 로 등록한 명령을 구조층이 풀 때 쓴다(2026-11-16).
function exportedCommandIdsOf(g) {
  const out = [];
  for (const st of g.get("export_statement")) {
    const decl = st.namedChildren.find((c) => c.type === "lexical_declaration");
    if (!decl) continue;
    for (const d of decl.namedChildren) {
      if (d.type !== "variable_declarator") continue;
      const name = d.childForFieldName("name");
      if (!name || name.type !== "identifier") continue;
      let v = unwrap(d.childForFieldName("value"));
      if (v && v.type === "call_expression" && v.childForFieldName("function")?.text === "Object.freeze") v = unwrap(firstArg(v));
      if (!v) continue;
      const s = stringValue(v);
      if (s !== null && CMD_ID.test(s)) out.push({ name: name.text, value: s, line: lineOf(d) });
      if (v.type !== "object") continue;
      for (const p of v.namedChildren) {
        if (p.type !== "pair") continue;
        const k = p.childForFieldName("key");
        const key = k ? (stringValue(k) ?? k.text) : null;
        const pv = stringValue(unwrap(p.childForFieldName("value")));
        if (key && pv !== null && CMD_ID.test(pv)) out.push({ name: `${name.text}.${key}`, value: pv, line: lineOf(p) });
      }
    }
  }
  return out;
}

// 명령 등록을 감싼 같은 파일 함수 — 매개변수를 그대로 registerCommand 의 첫 인자로 넘기는 함수 이름 → 그 매개변수 위치.
// registerCommandOnce(context, state, commands, ID, cb) { commands.registerCommand(ID, …) } 꼴(2026-11-16 실측).
function commandWrappersOf(g) {
  const out = new Map();
  for (const call of g.get("call_expression")) {
    const name = calleeName(call);
    if (!PROFILE.extract.commandRegister.has(name)) continue;
    const arg = unwrap(firstArg(call));
    if (!arg || arg.type !== "identifier") continue;
    let fn = call.parent;
    while (fn && !FUNCTION_TYPES.has(fn.type)) fn = fn.parent;
    if (!fn) continue;
    const idx = paramNames(fn).indexOf(arg.text);
    const fnName = functionName(fn);
    if (idx >= 0 && fnName && !PROFILE.extract.commandRegister.has(fnName)) out.set(fnName, idx);
  }
  return out;
}

function commandsOf(g, constants, rules = true) {
  const registered = [];
  const executed = [];
  const refs = []; // 다른 파일 상수로 등록 — 구조층이 그 파일의 exportedCommandIds 로 푼다
  let unresolvedRegister = false;
  const wrappers = rules ? commandWrappersOf(g) : new Map();
  const imported = rules ? importedNamesOf(g) : new Map();
  for (const call of g.get("call_expression")) {
    const name = calleeName(call);
    const viaWrapper = wrappers.has(name);
    if (!viaWrapper && !PROFILE.extract.commandRegister.has(name) && name !== PROFILE.extract.commandExecute) continue;
    const arg = viaWrapper ? argList(call)[wrappers.get(name)] : firstArg(call);
    if (!arg) continue;
    const v = resolveString(arg, constants);
    const ok = v !== null && NAME.test(v);
    if (name === PROFILE.extract.commandExecute) {
      if (ok) executed.push({ value: v, line: lineOf(call) });
      continue;
    }
    if (ok) {
      registered.push({ value: v, line: lineOf(call) });
      continue;
    }
    // 가져온 상수 — X.k 또는 X(X 는 상대 경로에서 가져온 이름)
    const a = unwrap(arg);
    const obj = a && a.type === "member_expression" ? unwrap(a.childForFieldName("object")) : a;
    const from = obj && obj.type === "identifier" ? imported.get(obj.text) : null;
    if (from) {
      const key = a.type === "member_expression" ? a.childForFieldName("property")?.text : null;
      refs.push({ source: from.source, name: key ? `${from.name}.${key}` : from.name, line: lineOf(call) });
    } else if (!viaWrapper && /^[A-Za-z_$]/.test(arg.text)) unresolvedRegister = true;
  }
  const constantsList = [];
  if (unresolvedRegister) {
    for (const p of g.get("pair")) {
      const v = stringValue(p.childForFieldName("value"));
      if (v !== null && CMD_ID.test(v)) constantsList.push({ value: v, line: lineOf(p) });
    }
    for (const d of g.get("variable_declarator")) {
      if (d.childForFieldName("name")?.type !== "identifier") continue;
      const v = stringValue(d.childForFieldName("value"));
      if (v !== null && CMD_ID.test(v)) constantsList.push({ value: v, line: lineOf(d) });
    }
    constantsList.sort((a, b) => a.line - b.line);
  }
  return { registered, executed, constants: constantsList, refs };
}

// ── VS Code 이벤트 ──
function hostEventsOf(g) {
  const events = [];
  for (const m of g.get("member_expression")) {
    const ev = m.childForFieldName("property")?.text;
    if (!ev || !HOST_EVENT.test(ev)) continue;
    const obj = m.childForFieldName("object");
    if (obj?.type !== "member_expression") continue;
    const root = obj.childForFieldName("object");
    const ns = obj.childForFieldName("property")?.text;
    if (root?.type === "identifier" && root.text === PROFILE.extract.apiRoot && HOST_NS.has(ns)) events.push({ value: `${ns}.${ev}`, line: lineOf(m) });
  }
  events.sort((a, b) => a.line - b.line);
  for (const call of g.get("call_expression")) {
    if (calleeName(call) === PROFILE.extract.fileWatcher.call) events.push({ value: PROFILE.extract.fileWatcher.event, line: lineOf(call) });
  }
  return events;
}

// ── 전역 이름 공간 ──
// 속성 사슬 — 뿌리 이름과 점 경로(첨자·호출이 끼면 거기서 끊긴다). 아니면 null.
function chainOf(node) {
  const parts = [];
  let n = node;
  while (n && n.type === "member_expression") {
    const p = n.childForFieldName("property");
    if (!p || p.type !== "property_identifier") return null;
    parts.unshift(p.text);
    n = n.childForFieldName("object");
  }
  if (!n || n.type !== "identifier") return null;
  return { root: n.text, parts };
}

function globalsOf(g) {
  const aliases = new Map([["window", ""], ["globalThis", ""]]);
  for (const d of g.get("variable_declarator")) {
    const name = d.childForFieldName("name");
    if (name?.type !== "identifier") continue;
    let v = unwrap(d.childForFieldName("value"));
    if (v?.type === "assignment_expression") v = unwrap(v.childForFieldName("left"));
    const c = v && v.type === "member_expression" ? chainOf(v) : null;
    if (c && GLOBAL_ROOTS.has(c.root) && c.parts.length && /^[A-Z]/.test(c.parts[0])) aliases.set(name.text, c.parts.join("."));
  }
  const members = g.get("member_expression");
  const defines = new Map();
  const uses = new Map();
  for (const m of members) {
    const parent = m.parent;
    // 가장 바깥 사슬만 — 부모가 이 노드를 object 로 가진 속성 접근이면 건너뛴다
    if (parent?.type === "member_expression" && parent.childForFieldName("object")?.id === m.id && parent.childForFieldName("property")?.type === "property_identifier") continue;
    const c = chainOf(m);
    if (!c || !aliases.has(c.root)) continue;
    const prefix = aliases.get(c.root);
    const p = prefix ? `${prefix}.${c.parts.join(".")}` : c.parts.join(".");
    if (!/^[A-Z]/.test(p)) continue;
    const isDefine = parent?.type === "assignment_expression" && parent.childForFieldName("left")?.id === m.id;
    const target = isDefine ? defines : uses;
    const line = lineOf(m);
    if (!target.has(p) || target.get(p) > line) target.set(p, line);
  }
  const list = (map) => [...map].map(([value, line]) => ({ value, line })).sort(byValue);
  return { defines: list(defines), uses: list(uses) };
}

// 멤버 사용 — 이름 → 그 이름 뒤에 붙은 속성 이름 집합(x.foo · x?.foo)
function memberPropsOf(g) {
  const map = new Map();
  for (const m of g.get("member_expression")) {
    const obj = m.childForFieldName("object");
    const prop = m.childForFieldName("property");
    if (obj?.type !== "identifier" || prop?.type !== "property_identifier") continue;
    if (!map.has(obj.text)) map.set(obj.text, new Set());
    map.get(obj.text).add(prop.text);
  }
  return map;
}

// ── 문자열에 심은 웹뷰 스크립트(P4) ──
// `<script` 나 acquireVsCodeApi 가 든 문자열을 JS 로 한 번 더 파싱해 송신·수신을 뽑는다 — 담은 파일이 확장 쪽이어도 웹뷰 쪽 사실이다.
// 줄 번호를 지키려고 ${…} 자리는 같은 길이의 `_` + 공백으로, <script> 밖(있을 때)은 줄바꿈만 남긴 공백으로 바꾼다.
const EMBED_MARK = PROFILE.extract.embedMark;
function blankKeepLines(text) {
  return text.replace(/[^\n]/g, " ");
}
function embeddedScriptText(node) {
  const start = node.startIndex;
  let text = node.text;
  if (node.type === "template_string") {
    for (const sub of node.namedChildren) {
      if (sub.type !== "template_substitution") continue;
      const a = sub.startIndex - start;
      const b = sub.endIndex - start;
      const piece = text.slice(a, b);
      text = text.slice(0, a) + "_" + blankKeepLines(piece.slice(1)) + text.slice(b);
    }
  }
  text = ` ${text.slice(1, -1)} `;
  if (!/<script\b/i.test(text)) return text;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>|$)/gi)) {
    const bodyAt = m.index + m[1].length;
    out += blankKeepLines(text.slice(last, bodyAt)) + m[2];
    last = bodyAt + m[2].length;
  }
  return out + blankKeepLines(text.slice(last));
}
function embeddedWebviewOf(g) {
  const sends = [];
  const receives = [];
  let receivesMessages = false;
  for (const node of g.get("template_string", "string")) {
    if (!EMBED_MARK.test(node.text)) continue;
    const tree = ts.parse(embeddedScriptText(node), "embedded.js");
    try {
      const inner = gather(tree.rootNode);
      const rowBase = node.startPosition.row;
      const shift = (x) => ({ value: x.value, line: x.line + rowBase });
      sends.push(...sendsOf(inner).map(shift));
      const r = receivesOf(inner, constantsOf(inner));
      receives.push(...r.receives.map(shift));
      receivesMessages = receivesMessages || r.receivesMessages;
    } finally {
      tree.delete();
    }
  }
  return sends.length || receives.length ? { sends, receives, receivesMessages } : null;
}

// 파일 본문에서 사실을 뽑아 리턴한다. options.file 로 문법을 고른다.
// options.rules === false 면 절제 변형 B0(머리말) — 추가 규칙을 끄고 파서 효과만 남긴다.
function extractFacts(src, options = {}) {
  const rules = options.rules !== false;
  const tree = ts.parse(src, options.file);
  try {
    const g = gather(tree.rootNode);
    const constants = rules ? constantsOf(g) : new Map();
    const recv = rules ? receivesOf(g, constants) : receivesPlainOf(g);
    const cmds = commandsOf(g, constants, rules);
    const globals = globalsOf(g);
    const facts = {
      globalDefines: globals.defines,
      globalUses: globals.uses,
      imports: importsOf(g, memberPropsOf(g)),
      sends: sendsOf(g, rules ? dataflowOf(g, constants) : null, constants),
      receives: recv.receives,
      receivesMessages: recv.receivesMessages,
      commandsRegistered: cmds.registered,
      commandConstants: cmds.constants,
      commandsExecuted: cmds.executed,
      hostEvents: hostEventsOf(g),
      description: headerDescription(src),
      syntaxErrors: g.count("ERROR"),
    };
    const embedded = rules ? embeddedWebviewOf(g) : null;
    if (embedded) facts.embeddedWebview = embedded;
    // 다른 파일 상수로 등록한 명령(규칙) — 있을 때만 싣는다(구조층 lib/structure.js resolveCommandRefs 가 푼다)
    if (cmds.refs.length) facts.commandRefs = cmds.refs;
    const exportedIds = rules ? exportedCommandIdsOf(g) : [];
    if (exportedIds.length) facts.exportedCommandIds = exportedIds;
    return facts;
  } finally {
    tree.delete();
  }
}

module.exports = { extractFacts };
