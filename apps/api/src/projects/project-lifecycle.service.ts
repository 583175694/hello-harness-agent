import {SandboxJobService} from '../sandbox/sandbox-job.service';
import {ConflictException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {ModuleRef} from '@nestjs/core';
import type {Prisma,ProjectDeletion,Session} from '@prisma/client';
import {RunRepository} from '../runs/run.repository';
import {RunObjectStorage} from '../run-storage/run-object.storage';
import {FileStorage} from '../file-storage/file-storage';
import {SandboxManagerService} from '../sandbox/sandbox-manager.service';
import {ProjectsRepository} from './projects.repository';

const busy=()=>new ConflictException({code:'WORKSPACE_BUSY',detail:'会话有运行中的任务、文件写入或迁移，请稍后重试。'});
const active={status:{in:['queued','running','cancel_requested']} } satisfies Prisma.AgentRunWhereInput;
type Manifest={
  files:{projectId:string|null,sessionId:string|null,fileId:string}[];
  runs:string[];
  sandboxes:{sessionId:string,providerSandboxId:string,mountId:string|null}[];
};
function state(t:ProjectDeletion){
 const {id:deletionId,projectId,status,deletedAt,completedAt,attempts,lastError}=t;
 return {deletionId,projectId,status,deletedAt,completedAt,attempts,lastError};
}
@Injectable()
export class ProjectLifecycleService implements OnModuleInit,OnModuleDestroy{
 private logger=new Logger(ProjectLifecycleService.name);
 private timer?:NodeJS.Timeout;
 private running=false;
 constructor(@Inject(SandboxJobService)private jobs:SandboxJobService,@Inject(ProjectsRepository)private repo:ProjectsRepository,@Inject(ModuleRef)private modules:ModuleRef,@Inject(SandboxManagerService)private sandbox:SandboxManagerService,@Inject(FileStorage)private files:FileStorage,@Inject(RunObjectStorage)private objects:RunObjectStorage){}
 private get db(){return this.repo.db}
 onModuleInit(){
  const tick=()=>void this.recover().catch(e=>this.logger.error(e));
  this.timer=setInterval(tick,10000);this.timer.unref();tick();
 }
 onModuleDestroy(){clearInterval(this.timer)}
 async recover(){
   if(this.running)return;
   this.running=true;
   try{
     const stale=new Date(Date.now()-15*60000);
     await this.db.session.updateMany({where:{removingAt:{lt:stale}},data:{removingAt:null}});
     await this.db.file.updateMany({where:{removingAt:{lt:stale}},data:{removingAt:null}});
     // 仅收敛冻结后无人续租的在途项目写入；清单仍会覆盖三个变体。
     await this.db.file.updateMany({where:{project:{deletingAt:{not:null}},status:'processing',updatedAt:{lt:stale}},data:{status:'failed',errorCode:'FILE_PARSE_TIMEOUT'}});
     const moves=await this.db.session.findMany({where:{moveId:{not:null}},orderBy:{updatedAt:'asc'}});
     for(const s of moves) await this.finishMove(s).catch(e=>this.logger.error(e));
     const revoked=await this.db.sandboxInstance.findMany({where:{status:'destroying'}});
     for(const r of revoked)await this.sandbox.disposeWorkspace(r.sessionId,r).then(()=>this.jobs.forgetWorkspace(r.sessionId)).catch(e=>this.logger.warn(e));
     const tasks=await this.db.projectDeletion.findMany({where:{status:{in:['deleting','cleaning']},nextAttemptAt:{lte:new Date()}},orderBy:{nextAttemptAt:'asc'},take:30});
     for(const t of tasks)await this.process(t.id);
   }finally{this.running=false}
 }
 private async lockMove(tx:Prisma.TransactionClient,s:Session,target:string|null){
   for(const id of [...new Set([s.projectId,target])].sort())if(id)await this.repo.lock(tx,s.userId,id);
   await tx.$queryRaw`SELECT id FROM sessions WHERE id=${s.id} FOR UPDATE`;
   const current=await tx.session.findFirst({where:{id:s.id,userId:s.userId,projectId:s.projectId,removingAt:null}});
   if(!current||await tx.agentRun.count({where:{sessionId:s.id,...active}})||
      await tx.file.count({where:{status:'processing',OR:[{sessionId:s.id},{sourceSessionId:s.id}]}}))throw busy();
   return current;
 }
 async move(userId:string,sessionId:string,projectId:string|null){
    const s=await this.db.session.findFirst({where:{userId,id:sessionId}});
    if(!s)throw new NotFoundException();
    const moving=await this.db.$transaction(async tx=>{
      const current=await this.lockMove(tx,s,projectId);
      if(current.moveId){
        if(current.moveTargetId!==projectId||!s.moveId)throw busy();
        return current;
      }
      if(s.projectId===projectId)return current;
      if(s.projectId)await tx.projectMessageEmbedding.deleteMany({where:{projectId:s.projectId,message:{sessionId}}});
      return tx.session.update({where:{id:sessionId},data:{scopeVersion:{increment:1},moveId:crypto.randomUUID(),moveTargetId:projectId}});
    });
    const done=!moving.moveId||await this.finishMove(moving);
    return {sessionId,projectId:done?projectId:s.projectId,status:done?'completed':'retry'};
 }
 private async finishMove(s:Session){
   const record=await this.db.sandboxInstance.findUnique({where:{sessionId:s.id}});
   try{
     if(record)await this.sandbox.disposeWorkspace(s.id,record);
     else await this.sandbox.disposeWorkspace(s.id);
     this.jobs.forgetWorkspace(s.id);
   }catch{this.logger.warn('会话迁移等待沙箱销毁 '+s.id);return false}
   await this.db.$transaction(async tx=>{
     const fresh=await tx.session.findUnique({where:{id:s.id}});
     if(fresh?.moveId!==s.moveId)return;
     const current=await this.lockMove(tx,s,s.moveTargetId);
     if(current.moveId!==s.moveId||await tx.sandboxInstance.count({where:{sessionId:s.id}}))throw busy();
     await tx.session.update({where:{id:s.id},data:{moveId:null,moveTargetId:null,projectId:s.moveTargetId}});
     await tx.project.updateMany({where:{id:{in:[s.projectId,s.moveTargetId].filter((x):x is string=>!!x)}},data:{lastActivityAt:new Date()}});
   });
   return true;
 }
 async remove(userId:string,projectId:string){
   const existing=await this.db.projectDeletion.findFirst({where:{userId,projectId}});
   if(existing)return state(existing);
   const sessions=await this.db.session.findMany({where:{projectId,userId},select:{id:true}});
   for(const s of sessions)await this.modules.get(RunRepository,{strict:false}).interruptStaleForSession(s.id);
   const task=await this.db.$transaction(async tx=>{
     await tx.$queryRaw`SELECT id FROM projects WHERE id=${projectId} AND user_id=${userId} FOR UPDATE`;
     const old=await tx.projectDeletion.findFirst({where:{userId,projectId}});
     if(old)return old;
     await this.repo.lock(tx,userId,projectId);
     if(await tx.session.count({where:{OR:[{moveTargetId:projectId},{projectId,OR:[{moveId:{not:null}},{removingAt:{not:null}},{runs:{some:active}}]}]}}))throw busy();
     const outside={session:{isNot:{projectId}}};
     if(await tx.file.count({where:{session:{projectId},removingAt:{not:null}}}))throw busy();
     if(await tx.artifact.count({where:{session:{projectId},OR:[{children:{some:outside}},{restorations:{some:outside}},{currentFor:outside}]}}))
       throw new ConflictException({code:'PROJECT_REFERENCED',detail:'其他会话仍引用此项目的产物，请先处理引用。'});
     await tx.project.update({where:{id:projectId},data:{deletingAt:new Date()}});
     return tx.projectDeletion.create({data:{id:crypto.randomUUID(),projectId,userId}});
   });
   void this.process(task.id).catch(e=>this.logger.error(e));
   return state(task);
 }
 async status(userId:string,id:string,retry=false){
    const t=await this.db.projectDeletion.findFirst({where:{id,userId}});
    if(!t)throw new NotFoundException();
    if(!retry||t.status==='completed')return state(t);
    await this.db.projectDeletion.updateMany({where:{id,status:'failed'},data:{status:t.deletedAt?'cleaning':'deleting',attempts:0,nextAttemptAt:new Date()}});
    await this.process(id);
    return this.db.projectDeletion.findUniqueOrThrow({where:{id}}).then(state);
 }
 async process(id:string){
   // 领取短租约。崩溃后由下一轮扫描继续，清理操作按稳定标识幂等。
   const lease=new Date(Date.now()+120000);
   if(!(await this.db.projectDeletion.updateMany({where:{id,status:{in:['deleting','cleaning']},nextAttemptAt:{lte:new Date()}},data:{nextAttemptAt:lease}})).count)return;
   let t=await this.db.projectDeletion.findUniqueOrThrow({where:{id}});
   const {projectId}=t;
   try{
     if(!t.deletedAt){
       t=await this.db.$transaction(async tx=>{
         await tx.$queryRaw`SELECT id FROM projects WHERE id=${projectId} FOR UPDATE`;
         const pending=await tx.file.count({where:{status:'processing',OR:[{projectId},{session:{projectId}}]}});
         if(pending)return tx.projectDeletion.update({where:{id},data:{nextAttemptAt:new Date(Date.now()+3000),lastError:'WAITING_FOR_WRITERS'}});
         const [snapshot]=await tx.$queryRaw<{manifest:Prisma.InputJsonObject}[]>`SELECT workspace_manifest(${projectId}) AS manifest`;
         if(!snapshot)throw new Error('missing manifest');
         await tx.artifact.updateMany({where:{session:{projectId}},data:{sourceArtifactId:null,parentArtifactId:null}});
         await tx.project.delete({where:{id:projectId,deletingAt:{not:null}}});
         return tx.projectDeletion.update({where:{id},data:{manifest:snapshot.manifest,deletedAt:new Date(),status:'cleaning',lastError:null}});
       },{timeout:30000});
     }
     if(!t.deletedAt)return;
     const m=t.manifest as unknown as Manifest;
     for(const box of m.sandboxes){await this.sandbox.disposeWorkspace(box.sessionId,box);this.jobs.forgetWorkspace(box.sessionId)}
     for(const f of m.files){
       const scope=f.projectId?{projectId:f.projectId}:{sessionId:f.sessionId!};
       await this.files.deleteFile({...scope,fileId:f.fileId});
       await this.db.fileCleanupTask.updateMany({where:{scopeKind:f.projectId?'project':'session',scopeId:f.projectId??f.sessionId!,fileId:f.fileId},data:{status:'completed',lastError:null}});
     }
     for(const run of m.runs)await this.objects.deletePrefix({prefix:'runs/'+run+'/'});
     await this.db.projectDeletion.updateMany({where:{id,nextAttemptAt:lease},data:{status:'completed',completedAt:new Date(),lastError:null}});
   }catch(e){
     const attempts=t.attempts+1;
     const lastError=t.deletedAt?'RESOURCE_CLEANUP_FAILED':'DATABASE_DELETE_FAILED';
     this.logger.error({id,attempts,lastError,reason:e instanceof Error?e.name:'unknown'});
     await this.db.projectDeletion.updateMany({where:{id,nextAttemptAt:lease},data:{attempts,lastError,status:attempts>=5?'failed':t.status,nextAttemptAt:new Date(Date.now()+5000*2**attempts)}});
   }
 }
}
