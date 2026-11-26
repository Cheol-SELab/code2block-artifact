"use strict";
// 호스트 쪽 패널 — 웹뷰와 메시지를 주고받는다
const vscode = require("vscode");
const fs = require("fs");
const util = require("./util");

function activate(context, panel) {
  context.subscriptions.push(vscode.commands.registerCommand("sample.open", () => {}));
  vscode.workspace.onDidChangeTextDocument(() => util.refresh());
  panel.webview.onDidReceiveMessage((message) => {
    if (message.type === "ready") {
      panel.webview.postMessage({ type: "model", payload: fs.existsSync("x") });
    }
  });
  vscode.commands.executeCommand("workbench.action.closePanel");
}

module.exports = { activate };
