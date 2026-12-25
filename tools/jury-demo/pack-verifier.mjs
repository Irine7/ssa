// Run from the repository root with the pinned dev dependencies.
import {build} from "esbuild";
import {mkdir,readFile,readdir,copyFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const dir=process.argv[2];
if(!dir)throw Error("Supply an output directory");
await mkdir(dir,{recursive:true});
const {metafile}=await build({entryPoints:["tools/jury-demo/verify-ssa.mjs","tools/jury-demo/verify24.mjs","tools/jury-demo/verify25.mjs","tools/jury-demo/verify26.mjs"],platform:"node",target:"node24",
  bundle:true,format:"esm",outdir:dir,outExtension:{".js":".mjs"},metafile:true,
  banner:{js:'import {createRequire as makeRequire} from "node:module";const require=makeRequire(import.meta.url);'}});
const packages=new Set();
for(const path of Object.keys(metafile.inputs)){
  const parts=path.split("/"),i=parts.lastIndexOf("node_modules")+1;
  if(i)packages.add(parts.slice(0,i+(parts[i].startsWith("@")?2:1)).join("/"));
}
const notices=[];
for(const root of packages){
  const {name,version}=JSON.parse(await readFile(join(root,"package.json")));
  const files=(await readdir(root)).filter(n=>/^(licen[cs]e|notice|copying)(\.|$)/i.test(n));
  if(!files.length)throw Error("Check license for "+name);
  notices.push(name+" "+version);
  for(const file of files)notices.push(await readFile(join(root,file),"utf8"));
}
await writeFile(join(dir,"DEPENDENCIES.txt"),notices.join("\n\n"));
await copyFile("fixtures/recorded/jury-shop/merchant.json.gz",join(dir,"merchant.json.gz"));
await copyFile("fixtures/recorded/jury-shop/store24.json.gz",join(dir,"store24.json.gz"));
await copyFile("fixtures/recorded/jury-shop/shop25.json.gz",join(dir,"shop25.json.gz"));
await copyFile("fixtures/recorded/jury-shop/anchor25.json",join(dir,"anchor25.json"));
await copyFile("fixtures/recorded/jury-shop/shop26.json.gz",join(dir,"shop26.json.gz"));
await copyFile("COPYRIGHT.md",join(dir,"COPYRIGHT.md"));
await writeFile(join(dir,"RUN.txt"),`SSA 2.6 | Node 24.19, no installation of packages needed.
Unzip and run inside this directory:
node verify-ssa.mjs merchant.json.gz
node verify-ssa.mjs merchant.json.gz --online
node verify-ssa.mjs merchant.json.gz --historical
node verify24.mjs store24.json.gz
node verify24.mjs store24.json.gz --online
node verify25.mjs shop25.json.gz
node verify25.mjs shop25.json.gz --online
node verify26.mjs shop26.json.gz
node verify26.mjs shop26.json.gz --online
Optional CSV input for this shop only: node verify26.mjs shop26.json.gz --input broken.csv --output new.csv

The first command verifies the pinned archive, signatures and internal consistency.
The second also discovers USDC movements on Stellar Testnet and checks all 96 receipts.
The third reads saved hashes via Horizon and checks the refund effects, without proving complete coverage.
The fourth and fifth check the five-buyer Testnet run and optionally discover movement transactions via RPC.
The 2.5 pair checks the 2.5 binding exercise. The merchant committed the signed document before payment.
Keep anchor25.json next to shop25.json.gz. The SDF status is recorded. The network check re-reads the transfer.
The 2.6 commands check the 100-order shop. Online, they also check the buyer's USDC transfer
events from SDF funding through the WC-13 purchase. CSV output requires a new file.
HOLD is intentional. A capture cannot issue a current WooCommerce review.
History may expire. An unavailable online check is inconclusive. The store records
are local observations. No private keys, signing or submission.
`);
