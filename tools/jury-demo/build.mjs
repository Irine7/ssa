import {readFileSync} from "node:fs";
import {build} from "esbuild";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
const out=process.argv[2]||fileURLToPath(new URL("../../apps/web/public/full-orbit/",import.meta.url));
for (const name of ["desk","bell","merchant","store-ui","pilot24-ui"])await build({entryPoints:[fileURLToPath(new URL(name+".mjs",import.meta.url))],outfile:join(out,name+".js"),
  banner:name==="merchant"?{js:"/*! qrcode-generator "+readFileSync(new URL("../../THIRD_PARTY_NOTICES.md",import.meta.url),"utf8").split("## qrcode-generator ")[1]+" */"}:{},
  bundle:true,platform:"browser",target:"es2022",format:"esm",minify:true,legalComments:"inline"});
