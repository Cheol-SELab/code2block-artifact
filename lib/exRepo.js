"use strict";
// Optional product-editor integration is explicit in the public artifact.
const fs = require("fs");
const path = require("path");
function findExRepo() {
  const configured = process.env.SELAB_EX_REPO;
  const dir = configured ? path.resolve(configured) : null;
  return { dir: dir && fs.existsSync(dir) ? dir : null, found: Boolean(dir && fs.existsSync(dir)) };
}
module.exports = { findExRepo };
