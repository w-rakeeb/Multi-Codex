"use strict";
const { updateRoster } = require("./Storage.cjs");

async function select(info, target) {
  await updateRoster((state) => {
    const { accounts } = state;
    if (
      info.selection.pinnedIndex !== (state.pinnedAccountIndex ?? null) ||
      info.accounts.length !== accounts.length ||
      info.accounts.some(
        (a, i) => a.ref !== accounts[i].ref || a.enabled !== (accounts[i].enabled !== false),
      ) ||
      (target && (accounts[target.id]?.ref !== target.ref || accounts[target.id].enabled === false))
    )
      throw Error("Workspace changed. Refresh before switching.");
    state.pinnedAccountIndex = target?.id ?? null;
  });
}
module.exports = { select };
