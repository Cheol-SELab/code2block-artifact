// 웹뷰 스크립트 — 호스트가 보낸 모델을 그린다
(function () {
  const vscode = acquireVsCodeApi();
  window.addEventListener("message", (event) => {
    const message = event.data || {};
    if (message.type === "model") draw(message.payload);
  });
  // vscode.postMessage({ type: "ghost" });  주석 속 코드는 사실이 아니다
  vscode.postMessage({
    type: "ready",
  });
  function draw() {}
})();
