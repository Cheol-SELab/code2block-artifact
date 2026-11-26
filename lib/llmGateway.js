"use strict";

/*----------------------------------------------------------------------------+-
[code2block/llmGateway] OpenAI 호환 게이트웨이를 부르는 LLM 함수 — 헤드리스 실행기용
-+----------------------------------------------------------------------------+-
- 기능
  * createGatewayLlm({ baseUrl, apiKey, model }) → async ({system, user}) => 응답 텍스트
- 원칙
  * 파이프라인(enrich.js)은 이 파일을 모른다 — 실행기가 만들어 주입한다. 제품에 붙일 때는
    호스트(SE Agent)가 자기 LLM 호출을 대신 넣는다(계획서 결정 D2).
  * 키는 받기만 하고 로그·예외 메시지에 싣지 않는다.
-+----------------------------------------------------------------------------*/

function createGatewayLlm({ baseUrl, apiKey, model, timeoutMs = 300000 }) {
  if (!apiKey) throw new Error("게이트웨이 키가 없습니다");
  if (!model) throw new Error("모델이 없습니다");
  const url = `${String(baseUrl).replace(/\/+$/, "")}/chat/completions`;

  const post = async (body) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      return { status: res.status, text };
    } finally {
      clearTimeout(timer);
    }
  };

  return async ({ system, user }) => {
    const base = { model, messages: [{ role: "system", content: system }, { role: "user", content: user }] };
    let r = await post({ ...base, response_format: { type: "json_object" } });
    // JSON 모드를 모르는 모델은 400 을 낸다 — 그때만 JSON 모드 없이 한 번 더
    if (r.status === 400 && /response_format|json/i.test(r.text)) r = await post(base);
    if (r.status < 200 || r.status >= 300) throw new Error(`게이트웨이 HTTP ${r.status}: ${r.text.slice(0, 300)}`);
    const data = JSON.parse(r.text);
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (typeof content !== "string") throw new Error("게이트웨이 응답에 본문이 없습니다");
    return content;
  };
}

module.exports = { createGatewayLlm };
