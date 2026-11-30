'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const [installDir, vault, agent] = process.argv.slice(2);
if (!installDir || !vault || !['codex','workbuddy'].includes(agent) || !path.isAbsolute(installDir) || !path.isAbsolute(vault)) throw Error('Arguments: absolute installDir, absolute vault, codex|workbuddy');
const appRoot = path.join(installDir,'resources','app.asar');
const metadata = require(path.join(appRoot,'package.json'));
if (metadata.ayouInstalledProfile !== 'ayou-workbench-public') throw Error('Unexpected installed edition');
const dataDir = path.join(process.env.APPDATA,metadata.ayouInstalledProfile,'data','desktop-settings','workbench');
const {Store} = require(path.join(appRoot,'lib','store.cjs'));
const {setupConnection} = require(path.join(appRoot,'lib','connect.cjs'));
const store = new Store({dataDir});
if (store.vault && path.resolve(store.vault)!==path.resolve(vault)) throw Error('Existing workbench uses another vault; select it or change through the workbench');
store.setVault(vault);
const text = '# Ayou installation check\nThis sample checks search and source reading.\nayou-public-setup-check';
let note = store.listNotes().find(n=>n.title==='Ayou installation check' && n.text===text);
if (!note) note = store.importText({name:'Ayou installation check.md',text});
const setup = setupConnection({agent,dataDir,nodePath:process.execPath,appRoot});
const child = spawn(process.execPath,[path.join(appRoot,'lib','mcp.cjs'),'--data-dir',dataDir],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:['pipe','pipe','pipe'],windowsHide:true});
let seq=0, buffer='';
const pending=new Map();
child.stdout.setEncoding('utf8');
child.stdout.on('data',chunk=>{
 buffer+=chunk;
 let newline;
 while((newline=buffer.indexOf('\n'))>=0){
  const line=buffer.slice(0,newline);buffer=buffer.slice(newline+1);
  if(!line.trim())continue;
  const result=JSON.parse(line),receiver=pending.get(result.id);
  if(receiver){pending.delete(result.id);receiver(result);}
 }
});
const call=(method,params)=>new Promise((resolve,reject)=>{
 const id=++seq;
 const timeout=setTimeout(()=>{pending.delete(id);reject(Error('MCP timeout'));},10000);
 pending.set(id,response=>{clearTimeout(timeout);response.error?reject(Error(JSON.stringify(response.error))):resolve(response.result);});
 child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
});
function content(result){
 if(result.isError)throw Error(JSON.stringify(result));
 return result.structuredContent || JSON.parse(result.content.find(c=>c.type==='text').text);
}
(async()=>{
 await call('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'ayou-install-check',version:'1'},capabilities:{}});
 child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const found=content(await call('tools/call',{name:'ayou_search',arguments:{query:'ayou-public-setup-check'}}));
 const hit=found.hits.find(h=>h.id===note.id);
 if(!hit)throw Error('Sample not searchable');
 const read=content(await call('tools/call',{name:'ayou_read',arguments:{id:hit.id}}));
 if(!read.text?.includes('ayou-public-setup-check'))throw Error('Source readback failed');
 console.log(JSON.stringify({version:metadata.version,agent,setup:setup.status,backups:setup.backups,searchAndRead:true,clientSessionVerified:false,next:'Reload the Agent, then call ayou_search and ayou_read for ayou-public-setup-check.'}));
})().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>{child.stdin.end();const timer=setTimeout(()=>child.kill(),2000);timer.unref();});
