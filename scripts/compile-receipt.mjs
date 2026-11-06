import fs from 'node:fs';
import solc from 'solc';
const name='CommerceReceipt.sol';
const input={language:'Solidity',sources:{[name]:{content:fs.readFileSync('contracts/src/'+name,'utf8')}},settings:{optimizer:{enabled:true,runs:200},evmVersion:'cancun',outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object']}}}};
input.sources['ReceiptReceivers.sol']={content:fs.readFileSync('contracts/test/ReceiptReceivers.sol','utf8')};
const out=JSON.parse(solc.compile(JSON.stringify(input),{import:path=>{try{return {contents:fs.readFileSync('node_modules/'+path,'utf8')}}catch{return {error:'Import missing: '+path}}}}));
for(const e of out.errors||[])if(e.severity==='error')throw new Error(e.formattedMessage);
const artifact=out.contracts[name].CommerceReceipt;
fs.mkdirSync('contracts/artifacts',{recursive:true});
fs.writeFileSync('contracts/artifacts/CommerceReceipt.json',JSON.stringify({compiler:solc.version(),abi:artifact.abi,bytecode:'0x'+artifact.evm.bytecode.object,deployedBytecode:'0x'+artifact.evm.deployedBytecode.object},null,2)+'\n');
console.log('Receipt artifact compiled (no network transaction).');

for(const name of ['RejectingReceiver','ReentrantReceiver']){const a=out.contracts['ReceiptReceivers.sol'][name];fs.writeFileSync('contracts/artifacts/'+name+'.json',JSON.stringify({abi:a.abi,bytecode:'0x'+a.evm.bytecode.object})+'\n');}
