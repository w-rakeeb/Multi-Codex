"use strict";
const path = require("node:path");
const { profiles, observer } = require("./Paths.cjs");
const { seatRef } = require("./Snapshot.cjs");

// Use the same entry points as the bundled manager's switch and unpin commands.
// Keep the manager's own storage lock, affinity generation and sync behavior.
const lib = "./node_modules/codex-multi-auth/dist/lib/";
function load() {
  return Promise.all([
    import(lib + "storage.js"),
    import(lib + "codex-manager/commands/switch.js"),
    import(lib + "codex-manager/commands/unpin.js"),
    import(lib + "codex-manager/persist-selected-account.js"),
  ]);
}
async function select(info, target) {
  if (
    observer ||
    !process.env.CODEX_HOME ||
    path.resolve(process.env.CODEX_HOME) !== path.resolve(profiles, "Codex") ||
    path.resolve(process.env.CODEX_MULTI_AUTH_DIR || ".") !== path.resolve(profiles)
  )
    throw Error("Check the active manager folder before switching.");
  const [store, { runSwitchCommand }, { runUnpinCommand }, { persistAndSyncSelectedAccount }] = await load();
  const quiet = () => {};
  const deps = {
    setStoragePath: store.setStoragePath,
    getStoragePath: store.getStoragePath,
    saveAccounts: store.saveAccounts,
    persistAndSyncSelectedAccount,
    logInfo: quiet,
    logWarn: quiet,
    logError: quiet,
    async loadAccounts() {
      if (path.resolve(store.getStoragePath()) !== path.resolve(profiles, "openai-codex-accounts.json"))
        throw Error("Unexpected manager storage path.");
      const state = await store.loadAccounts();
      if (
        !state ||
        state.accounts.length !== info.accounts.length ||
        (state.pinnedAccountIndex ?? null) !== (info.selection.pinnedIndex ?? null)
      )
        throw Error("Workspace selection changed. Refresh before switching.");
      const refs = await Promise.all(state.accounts.map(seatRef));
      if (
        info.accounts.some((a, i) => a.ref !== refs[i]) ||
        (target && (target.ref !== refs[target.id] || state.accounts[target.id]?.enabled === false))
      )
        throw Error("Workspace changed. Refresh before switching.");
      return state;
    },
  };
  const result = target ? await runSwitchCommand([String(target.id + 1)], deps) : await runUnpinCommand(deps);
  if (result !== 0) throw Error("The manager could not save the selected workspace.");
}
module.exports = { select, load };
