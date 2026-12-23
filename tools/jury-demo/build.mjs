import {build} from "esbuild";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
const out=process.argv[2]||fileURLToPath(new URL("../../apps/web/public/full-orbit/",import.meta.url));
await build({entryPoints:[fileURLToPath(new URL("desk.mjs",import.meta.url))],outfile:join(out,"desk.js"),
  bundle:true,platform:"browser",target:"es2022",format:"esm",minify:true,legalComments:"inline"});
