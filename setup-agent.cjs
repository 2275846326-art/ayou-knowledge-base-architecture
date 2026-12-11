'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');

const [installDir, vault, agent] = process.argv.slice(2);
if (!installDir || !vault || !['codex','workbuddy','agy'].includes(agent) || !path.isAbsolute(installDir) || !path.isAbsolute(vault)) {
  throw Error('Arguments: absolute installDir, absolute vault, codex|workbuddy|agy');
}
const appRoot = path.join(installDir,'resources','app.asar');
const metadata = require(path.join(appRoot,'package.json'));
if (metadata.ayouInstalledProfile !== 'ayou-workbench-public') throw Error('Unexpected installed edition');
const dataDir = path.join(process.env.APPDATA,metadata.ayouInstalledProfile,'data','desktop-settings','workbench');
const {Store} = require(path.join(appRoot,'lib','store.cjs'));
const {setupConnection} = require(path.join(appRoot,'lib','connect.cjs'));

function setupAgyConnection({dataDir: targetDataDir, nodePath, appRoot: targetAppRoot}) {
  const home = process.env.USERPROFILE || os.homedir();
  const configDir = path.join(home, '.gemini', 'config');
  const configPath = path.join(configDir, 'mcp_config.json');
  fs.mkdirSync(configDir, {recursive: true});
  const before = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : null;
  let parsed = {};
  if (before !== null && before.trim()) {
    try { parsed = JSON.parse(before); }
    catch { throw Error('Antigravity 配置 mcp_config.json 格式无法解析，原文件已保留。'); }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Antigravity 配置 mcp_config.json 顶层必须为对象，原文件已保留。');
  }
  if (parsed.mcpServers !== undefined && (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || Array.isArray(parsed.mcpServers))) {
    throw Error('Antigravity 配置 mcpServers 格式无效，原文件已保留。');
  }
  const servers = {...(parsed.mcpServers || {})};
  const entry = {
    command: path.resolve(nodePath),
    args: [path.join(path.resolve(targetAppRoot), 'lib', 'mcp.cjs'), '--data-dir', path.resolve(targetDataDir)],
    env: {ELECTRON_RUN_AS_NODE: '1'},
    enabledTools: ['ayou_status','ayou_search','ayou_read','ayou_tasks','ayou_task','get_core_rules','search_knowledge_base','read_knowledge_doc']
  };
  const backups = [];
  if (before !== null) {
    const bakDir = path.join(configDir, '.ayou-workbench-backups');
    fs.mkdirSync(bakDir, {recursive: true});
    const hash = crypto.createHash('sha256').update(before, 'utf8').digest('hex').slice(0, 16);
    const bakPath = path.join(bakDir, `mcp_config.json.${hash}.bak`);
    if (!fs.existsSync(bakPath)) fs.writeFileSync(bakPath, before, 'utf8');
    backups.push(bakPath);
  }
  servers['ayou-workbench'] = entry;
  const next = JSON.stringify({...parsed, mcpServers: servers}, null, 2) + '\n';
  fs.writeFileSync(configPath, next, 'utf8');
  return {status: 'configured', configPath, backups};
}

const store = new Store({dataDir});
if (store.vault && path.resolve(store.vault)!==path.resolve(vault)) throw Error('Existing workbench uses another vault; select it or change through the workbench');
store.setVault(vault);
const text = '# Ayou installation check\nThis sample checks search and source reading.\nayou-public-setup-check';
let note = store.listNotes().find(n=>n.title==='Ayou installation check' && n.text===text);
if (!note) note = store.importText({name:'Ayou installation check.md',text});

const setup = agent === 'agy'
  ? setupAgyConnection({dataDir, nodePath: process.execPath, appRoot})
  : setupConnection({agent, dataDir, nodePath: process.execPath, appRoot});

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
 const core=content(await call('tools/call',{name:'get_core_rules',arguments:{}}));
 if(!core.rules?.length || core.kernel?.mode!=='local-basic')throw Error('Basic core rules verification failed');
 const found=content(await call('tools/call',{name:'ayou_search',arguments:{query:'ayou-public-setup-check'}}));
 const hit=found.hits.find(h=>h.id===note.id);
 if(!hit)throw Error('Sample not searchable');
 const read=content(await call('tools/call',{name:'ayou_read',arguments:{id:hit.id}}));
 if(!read.text?.includes('ayou-public-setup-check'))throw Error('Source readback failed');
 console.log(JSON.stringify({version:metadata.version,agent,kernelMode:core.kernel.mode,coreRulesCount:core.rules.length,setup:setup.status,backups:setup.backups,searchAndRead:true,clientSessionVerified:false,next:'Reload the Agent, then call get_core_rules, ayou_search and ayou_read for ayou-public-setup-check.'}));
})().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>{child.stdin.end();const timer=setTimeout(()=>child.kill(),2000);timer.unref();});
