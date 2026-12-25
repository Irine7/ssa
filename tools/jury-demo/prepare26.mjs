import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {gzipSync} from "node:zlib";
import {createHash} from "node:crypto";
import {inspectShop,checkTrace} from "./shop25.mjs";
const [dir,out]=process.argv.slice(2);
if(!dir||!out)throw Error("Supply capture and empty output directories");
const read=name=>JSON.parse(readFileSync(join(dir,name+".json")));
const data=read("shop24"),pin=read("pin25"),trace=read("trace-live");
const file={data,...read("signed25"),trace,deposit:read("anchor26"),link:read("link26")};
const checked=await inspectShop(data,file,pin);
checkTrace(checked,file.terms,trace);
if(data.orders.length!==100||trace.recovery?.reimport!=="UNCHANGED"||!trace.ordinary)throw Error("Missing store results");
const bytes=gzipSync(JSON.stringify(file),{level:9});
const digest=createHash("sha256").update(bytes).digest("hex");
writeFileSync(join(out,"shop26.json.gz"),bytes,{flag:"wx"});
writeFileSync(join(out,"pin26.mjs"),"// Independently selected Testnet capture. No current lease.\nexport const shopPin="+
  JSON.stringify({...pin,latest:null})+";\nexport const archivePin="+JSON.stringify(digest)+";\n",{flag:"wx"});
console.log(digest);
