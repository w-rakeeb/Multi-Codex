"use strict";
const path = require("path");
const root = path.resolve(process.env.RELAY_DATA || path.join(__dirname, "..", "Data"));
const shared = process.env.RELAY_MANAGER || "";
const observer = !!shared;
const profiles = path.join(root, "Profiles");
const reports = path.join(observer ? shared : root, "Reports");
module.exports = { root, shared, profiles, observer, reports };
