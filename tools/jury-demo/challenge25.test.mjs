import {test,expect} from "vitest";
import {copyFileSync,mkdtempSync,readFileSync,rmSync,appendFileSync,unlinkSync} from "node:fs";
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
    const read=path=>JSON.parse(readFileSync(path,"utf8"));
    // The dependency lock is part of the runner identity. Preserve the 2.5 commitment.
    expect(digest("commit")).toBe("e2df56b3597e12a688b4f0b5cfd935ad8522491f46ae86192d50fdd7ecb42824");
    expect(()=>run("predict",digest("commit"))).toThrow(/AssertionError/);
    unlinkSync(file("commit"));
    copyFileSync(source("answers"),file("answers"));
    const lock=run("commit","");
    expect(read(file("commit"))).toEqual({...read(source("commit")),runner:"724c3d3b1c8d8669b1df733422a1d33224153646f02c158fe57ce1a78adba1ae"});
    unlinkSync(file("answers"));
    expect(()=>run("predict","0".repeat(64))).toThrow();
    const prediction=run("predict",lock);
    expect(digest("predictions")).toBe(prediction);
    for(const method of ["ssa","versioned","authenticated"])
      expect(read(file("predictions")).predictions[method].rows).toEqual(read(source("predictions")).predictions[method].rows);
    copyFileSync(source("answers"),file("answers"));
    run("score",prediction);
    expect(read(file("scores")).stats).toEqual(read(source("scores")).stats);
    appendFileSync(file("answers")," ");
    expect(()=>run("score",prediction)).toThrow(/AssertionError/);
  }finally{rmSync(dir,{recursive:true,force:true});}
},15000);
