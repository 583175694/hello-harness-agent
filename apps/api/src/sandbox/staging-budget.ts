import type {Prisma} from '@prisma/client';
import {sandboxLimits} from './sandbox-config';
import {sandboxStageFailed} from './sandbox-error';

export async function reserveInputs(tx:Prisma.TransactionClient,sessionId:string,providerId:string,sizes:Record<string,number>,projectIds:string[]=[]){
 await tx.$queryRaw`SELECT id FROM sandbox_instances WHERE session_id=${sessionId} FOR UPDATE`;
 const row=await tx.sandboxInstance.findFirst({where:{sessionId,providerSandboxId:providerId,status:'active'}});
 if(!row)throw sandboxStageFailed('沙箱已更换或正在回收，请重试。',true);
 const prior=(row.inputSizes??{}) as Record<string,number>;
 const merged={...prior,...sizes};
 const sum=(entries:Record<string,number>)=>Object.values(entries).reduce((a,b)=>a+b,0);
 if(Object.keys(merged).length>sandboxLimits.stageMaxFiles||sum(merged)>sandboxLimits.stageMaxBytes)
   throw sandboxStageFailed('新增需要 '+(sum(merged)-sum(prior))+' 字节、'+(Object.keys(merged).length-Object.keys(prior).length)+' 份，剩余 '+(sandboxLimits.stageMaxBytes-sum(prior))+' 字节、'+(sandboxLimits.stageMaxFiles-Object.keys(prior).length)+' 份，请缩小选择。',true);
 await tx.sandboxInstance.update({where:{id:row.id},data:{inputSizes:merged,stagedProjectFileIds:[...new Set([...row.stagedProjectFileIds,...projectIds])]}});
}
