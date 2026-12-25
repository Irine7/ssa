import {readFile,readdir,access} from "node:fs/promises";
import {join} from "node:path";
import assert from "node:assert/strict";
const root=process.argv[2], live=process.argv[3];
const tag="v2.6.0-hackathon";
const files=await readdir(root);
const paths=new Set();
for(const name of files.filter(f=>f.endsWith(".html"))){
  const html=await readFile(join(root,name),"utf8");
  if(name==="evidence.html"){
    assert(html.includes("SSA 2.6")&&html.includes("./shop26.json.gz")&&html.includes("./study26.json"));
    assert(html.includes("/"+tag+"/SSA-2.6-verify.zip") && html.includes("/"+tag+"/SSA-Full-Orbit.mp4"));
    assert(html.includes("SSA 2.5") && html.includes("/v2.5.0-hackathon/SSA-2.5-verify.zip"));
    assert(html.includes("SSA 2.4") && html.includes("/v2.4.0-hackathon/SSA-2.4-verify.zip"));
  }
  for(const [,url] of html.matchAll(/(?:href|src)="([^"]+)"/g)){
    if(url.includes("/releases/download/") && url.endsWith("ssa-settlement.zip"))assert(url.includes("/"+(name==="evidence.html"?"v2.2.0-hackathon":tag)+"/"));
    if(!url.startsWith("./"))continue;
    const path=url.split(/[?#]/)[0].slice(2);
    await access(join(root,path));
    paths.add(path);
  }
}
if(live){
  for(const path of ["index.html","evidence.html","pilot.html","bell.js","scale.json","woo-bell.json",...paths]){
    const target=new URL(path==="index.html"?"/":path.replace(/\.html$/,""),live);
    const res=await fetch(target,{signal:AbortSignal.timeout(20000)});
    assert(res.ok && Buffer.from(await res.arrayBuffer()).equals(await readFile(join(root,path))),path);
  }
}
console.log(live?"Live content matched":"Local targets found",paths.size,"linked files");
