import { runCodexMultiAuthCli } from "./node_modules/codex-multi-auth/dist/lib/codex-manager.js";
const result = await runCodexMultiAuthCli(["login", "--preserve-selection"]);
process.exit(result ?? 1);
