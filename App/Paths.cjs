"use strict";
const path = require("path");
const root = path.resolve(process.env.RELAY_DATA || path.join(__dirname, "..", "Data"));
const profiles = path.join(root, "Profiles");
const reports = path.join(root, "Reports");
module.exports = { root, profiles, reports };
