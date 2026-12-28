import {isAbsolute,join} from 'node:path';
import {mkdir,lstat,realpath,readFile,rm,writeFile} from 'node:fs/promises';
import {sandboxStageFailed} from './sandbox-error';

export const projectPath='/workspace/project';
export function safeSegment(value:string){
 if(!value||value==='.'||value==='..'||/[\/\\\p{Cc}]/u.test(value)||Buffer.byteLength(value)>255)throw sandboxStageFailed('项目文件路径无效。');
 return value;
}
export async function mountDirectory(id:string){
 const root=process.env.SANDBOX_PROJECT_MOUNT_ROOT;
 if(!root||!isAbsolute(root)||root==='/'||await realpath(root)!==root||!/^[0-9a-f-]{36}$/.test(id))throw sandboxStageFailed('项目只读挂载未配置或路径不安全。');
 return join(root,id);
}
export async function removeMount(id?:string|null){
 if(id)await rm(await mountDirectory(id),{recursive:true,force:true});
}
export async function writeMount(id:string,fileId:string,name:string,data:Buffer){
 const base=await mountDirectory(id);
 const dir=join(base,safeSegment(fileId));
 const path=join(dir,safeSegment(name));
 if(!(await lstat(base)).isDirectory())throw sandboxStageFailed('挂载目录无效。');
 await mkdir(dir,{mode:0o755}).catch(e=>{if(e.code!=='EEXIST')throw e});
 if(!(await lstat(dir)).isDirectory())throw sandboxStageFailed('禁止符号链接。');
 await writeFile(path,data,{flag:'wx',mode:0o444}).catch(async e=>{
  if(e.code!=='EEXIST'||!(await lstat(path)).isFile()||!(await readFile(path)).equals(data))throw sandboxStageFailed('无法覆盖只读文件。');
 });
}
