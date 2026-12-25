import {test,expect} from "vitest";
import {copyFileSync,mkdtempSync,readFileSync,rmSync,appendFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";

test("replay frozen predictions without answers, refuse later changes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"ssa25-"));
  const file=name=>join(dir,name+".json");
  const source=name=>"fixtures/recorded/jury-shop/challenge25/"+name+".json";
  const digest=name=>createHash("sha256").update(readFileSync(file(name))).digest("hex");
  const run=(mode,lock)=>execFileSync(process.execPath,["tools/jury-demo/challenge25.mjs",mode,dir,lock],{encoding:"utf8",stdio:"pipe"}).trim();
  try{
    for(const name of ["input","commit"])copyFileSync(source(name),file(name));
    const lock=digest("commit");
    expect(()=>run("predict","0".repeat(64))).toThrow();
    const prediction=run("predict",lock);
    expect(digest("predictions")).toBe(prediction);
    const read=path=>JSON.parse(readFileSync(path,"utf8"));
    for(const method of ["ssa","versioned","authenticated"])
      expect(read(file("predictions")).predictions[method].rows).toEqual(read(source("predictions")).predictions[method].rows);
    copyFileSync(source("answers"),file("answers"));
    run("score",prediction);
    expect(read(file("scores")).stats).toEqual(read(source("scores")).stats);
    appendFileSync(file("answers")," ");
    expect(()=>run("score",prediction)).toThrow(/AssertionError/);
  }finally{rmSync(dir,{recursive:true,force:true});}
},15000);
