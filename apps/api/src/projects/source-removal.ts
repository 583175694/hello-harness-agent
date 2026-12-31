import {ConflictException} from '@nestjs/common';
import type {PrismaService} from '../database/prisma.service';

// 外部存储操作不持有事务。与复制预留共用项目和会话行锁。
export async function removingSource<T>(db:PrismaService,sessionId:string,fileId:string,work:()=>Promise<T>){
 const removingAt=new Date();
 await db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT workspace_lock_session(${sessionId})::text`;
   if(await tx.file.count({where:{sourceFileId:fileId,status:'processing'}})||
     !(await tx.file.updateMany({where:{id:fileId,sessionId,removingAt:null},data:{removingAt}})).count)
     throw new ConflictException('文件正在复制或删除。');
 });
 try{return await work()}finally{
   await db.file.updateMany({where:{id:fileId,removingAt},data:{removingAt:null}});
 }
}
