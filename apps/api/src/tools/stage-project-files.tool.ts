import {createHash} from 'node:crypto';
import {Inject,Injectable} from '@nestjs/common';
import {AGENT_TOOL_NAMES,stageProjectFilesSchema} from '@harness/agent-protocol';
import {PrismaService} from '../database/prisma.service';
import {FileStorage} from '../file-storage/file-storage';
import {SandboxManagerService} from '../sandbox/sandbox-manager.service';
import {projectPath,safeSegment} from '../sandbox/project-mount';
import {SandboxError,sandboxStageFailed} from '../sandbox/sandbox-error';
import {reserveInputs} from '../sandbox/staging-budget';
import type {AgentTool,ToolExecutionContext,ToolExecutionResult} from './agent-tool.types';

@Injectable()
export class StageProjectFilesTool implements AgentTool<{fileIds:string[]}>{
 readonly name=AGENT_TOOL_NAMES.stageProjectFiles;
 readonly inputSchema=stageProjectFilesSchema;
 readonly executionPolicy={timeoutMs:60000,approval:'auto_execute' as const};
 constructor(@Inject(PrismaService)private db:PrismaService,@Inject(FileStorage)private storage:FileStorage,@Inject(SandboxManagerService)private manager:SandboxManagerService){}
 isAvailable(){return true}
 definition(){return {name:this.name,description:'仅按需将本次可用的项目资料加载到沙箱只读目录。返回实际路径。总输入最多 10 份、50 MiB。',parameters:{type:'object',properties:{fileIds:{type:'array',items:{type:'string'},minItems:1,maxItems:50}},required:['fileIds'],additionalProperties:false}}}
 async execute({fileIds}:{fileIds:string[]},{sessionId,userId,runId,signal}:ToolExecutionContext):Promise<ToolExecutionResult<unknown>>{
   try{
    const ids=[...new Set(fileIds)];
    const denied=()=>sandboxStageFailed('资料不属于当前任务、已失效或无权访问。');
    if(!runId||!ids.length)throw denied();
    const run=await this.db.agentRun.findFirst({where:{id:runId,sessionId,projectFileIds:{hasEvery:ids},session:{userId,moveId:null,project:{userId,deletingAt:null}}},select:{session:{select:{projectId:true}}}});
    const projectId=run?.session.projectId;
    if(!projectId||await this.db.file.count({where:{userId,projectId,id:{in:ids},status:'ready'}})!==ids.length)throw denied();
    if(!this.manager.isAvailable())throw sandboxStageFailed('沙箱未启用，无法加载项目资料。');
    const output=await this.manager.withSession(sessionId,async box=>{
      if(!box.stageProject||(!box.mountId&&process.env.NODE_ENV!=='test'))throw sandboxStageFailed('未提供安全的只读挂载，项目资料加载已禁用。');
      const where={id:{in:ids},projectId,userId,status:'ready' as const,project:{deletingAt:null}};
      const files=await this.db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT workspace_lock_session(${sessionId})::text`;
        const rows=await tx.file.findMany({where,select:{id:true,fileName:true,size:true,sha256:true}});
        if(rows.length!==ids.length)throw denied();
        const files=rows.map(f=>({...f,path:projectPath+'/'+safeSegment(f.id)+'/'+safeSegment(f.fileName)}));
        await reserveInputs(tx,sessionId,box.id,Object.fromEntries(files.map(f=>[f.path,f.size])),ids);
        return files;
      });
      for(const f of files){
        signal?.throwIfAborted();
        const {content}=await this.storage.readObject({projectId,fileId:f.id,variant:'original'});
        if(content.length!==f.size||createHash('sha256').update(content).digest('hex')!==f.sha256)throw denied();
        if(!await this.db.file.count({where:{...where,id:f.id}}))throw denied();
        await box.stageProject(f.id,f.fileName,content);
      }
      if(await this.db.file.count({where})!==ids.length)throw denied();
      await this.db.$executeRaw`UPDATE agent_runs SET staged_project_file_ids=ARRAY(SELECT DISTINCT unnest(staged_project_file_ids || ${ids}::text[])) WHERE id=${runId} AND session_id=${sessionId}`;
      return {files:files.map(f=>({fileId:f.id,path:f.path}))};
    },{signal});
    return {status:'succeeded',output};
   }catch(e){
    const error=e instanceof SandboxError?e:sandboxStageFailed('加载失败，请检查环境和文件状态。',true);
    return {status:'failed',error:{code:error.code,detail:error.detail,retryable:error.retryable}};
   }
 }
}
