// Killers Bot entrypoint for hosts that run `node index.js` directly
// (e.g. Pterodactyl/Wispbyte default startup command).
// Registers the tsx loader, then loads the TypeScript server.
// Locally you can also just use: npm start
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("tsx/cjs/api").register();
require("./server.ts");
