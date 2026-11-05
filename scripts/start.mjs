import { spawn } from 'node:child_process';

// Railway mounts one SQLite volume on this service. Keep HTTP and the durable
// webhook/receipt worker in the same container so both see that one database.
const children=[
  spawn(process.execPath,['server.js'],{stdio:'inherit',env:process.env}),
  spawn('node_modules/.bin/tsx',['scripts/worker.ts'],{stdio:'inherit',env:process.env}),
];
let shuttingDown=false;
function stop(code){
  if(shuttingDown)return;
  shuttingDown=true;
  for(const child of children)if(child.exitCode===null)child.kill('SIGTERM');
  const timeout=setTimeout(()=>process.exit(code),5000);timeout.unref();
  Promise.all(children.map(child=>new Promise(resolve=>{
    if(child.exitCode!==null||child.signalCode!==null)resolve(undefined);
    else child.once('exit',()=>resolve(undefined));
  }))).then(()=>process.exit(code));
}
for(const child of children){
  child.on('error',()=>stop(1));
  child.on('exit',(code)=>{if(!shuttingDown)stop(code===0?1:code||1)});
}
process.on('SIGTERM',()=>stop(0));
process.on('SIGINT',()=>stop(0));
