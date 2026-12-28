import {createHash} from 'node:crypto';
import {BadRequestException,ConflictException,Inject,Injectable,NotFoundException} from '@nestjs/common';
import type {SaveProjectFile} from '@harness/agent-protocol';
import type {Prisma} from '@prisma/client';
import {FileStorage,type FileVariant} from '../file-storage/file-storage';
import {ProjectsRepository} from './projects.repository';
import {ProjectsService,next,page} from './projects.service';
import {ProjectFilesService,view} from './project-files.service';

const missing=()=>new NotFoundException('来源已失效或版本不匹配，请重新选择。');
const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
@Injectable()
export class ProjectAssetsService {
 constructor(@Inject(ProjectsRepository) private repo:ProjectsRepository,@Inject(ProjectsService) private projects:ProjectsService,@Inject(ProjectFilesService) private files:ProjectFilesService,@Inject(FileStorage) private storage:FileStorage){}
 async list(userId:string,projectId:string,before?:string){
   await this.projects.get(userId,projectId);
   const session={userId,projectId,project:{deletingAt:null}};
   const where:Prisma.ArtifactSeriesWhereInput={userId,session,currentArtifact:{userId,session,status:'ready',file:{status:'ready',removingAt:null},OR:[{report:null},{report:{status:'ready',userId}}]}};
   if(before&&!await this.repo.db.artifactSeries.count({where:{...where,id:before}}))throw missing();
   const rows=await this.repo.db.artifactSeries.findMany({where,orderBy:[{updatedAt:'desc'},{id:'desc'}],...page(before),include:{currentArtifact:{include:{file:true,report:true}}}});
   return {nextBefore:next(rows),artifacts:rows.slice(0,30).map(s=>{
    const a=s.currentArtifact!;
    return {seriesId:s.id,sessionId:s.sessionId,artifactId:a.id,versionNumber:a.versionNumber,fileName:a.file.fileName,title:a.report?.title??a.file.fileName,reportId:a.report?.id??null,updatedAt:s.updatedAt};
   })};
 }
 async sources(userId:string,projectId:string,sessionId:string){
   const s=await this.repo.db.session.findFirst({where:{id:sessionId,userId,projectId,project:{userId,deletingAt:null}},select:{files:{where:{userId,status:'ready',removingAt:null,OR:[{origin:'user_uploaded',artifact:null},{artifact:{userId,sessionId,status:'ready',OR:[{report:null},{report:{status:'ready',userId}}]}}]},include:{artifact:{include:{report:true}}},orderBy:{createdAt:'desc'}}}});
   if(!s)throw missing();
   return {files:s.files.map(f=>({fileId:f.id,fileName:f.fileName,artifactId:f.artifact?.id??null,versionNumber:f.artifact?.versionNumber??null,reportId:f.artifact?.report?.id??null}))};
 }
 async save(userId:string,projectId:string,input:SaveProjectFile){
   const {sessionId,idempotencyKey:copyKey,artifactId,versionNumber,reportId,fileId}=input;
   const sourceSnapshot={sessionId,artifactId:artifactId??null,versionNumber:versionNumber??null,reportId:reportId??null,fileId:fileId??null};
   const {row,source}=await this.repo.db.$transaction(async tx=>{
     await this.repo.lock(tx,userId,projectId);
     const old=await tx.file.findUnique({where:{projectId_copyKey:{projectId,copyKey}}});
     if(old){
       if(!Object.entries(sourceSnapshot).every(([k,v])=>(old.sourceSnapshot as Prisma.JsonObject)?.[k]===v))throw new ConflictException('幂等键已用于其他来源。');
       return {row:old};
     }
     const [s]=await tx.$queryRaw<{move_id:string|null,removing_at:Date|null}[]>`SELECT move_id, removing_at FROM sessions WHERE id=${sessionId} AND user_id=${userId} AND project_id=${projectId} FOR UPDATE`;
     if(!s)throw missing();
     if(s.move_id||s.removing_at) throw new ConflictException('会话正在迁移或删除。');
     const source=await tx.file.findFirst({where:{sessionId,userId,status:'ready',removingAt:null,originalKey:{not:null},...(artifactId?{artifact:{id:artifactId,userId,sessionId,versionNumber,status:'ready',report:reportId?{id:reportId,userId,sessionId,status:'ready'}:null}}:{id:fileId,origin:'user_uploaded',artifact:null})}});
     if(!source||(!source.previewKey&&!source.normalizedKey)) throw missing();
     if(await tx.file.count({where:{projectId}})>=50)throw new ConflictException('每个项目最多 50 份资料。');
     const {fileName,mediaType,fileKind,size,sha256,width,height,contentHash,parserVersion,pageCount,lineCount,characterCount,overview}=source;
     const row=await tx.file.create({data:{id:crypto.randomUUID(),projectId,userId,copyKey,sourceSnapshot,sourceSessionId:sessionId,sourceFileId:source.id,fileName,mediaType,fileKind,size,sha256,width,height,contentHash,parserVersion,pageCount,lineCount,characterCount,overview:overview??undefined,processingStartedAt:new Date()}});
     return {row,source};
   });
   if(!source)return view(row);
   const copy=async(variant:FileVariant,contentType:string)=>{
     const {content}=await this.storage.readObject({sessionId,fileId:source.id,variant});
     if(variant==='original'&&(content.length!==source.size||digest(content)!==source.sha256))throw missing();
     const object={projectId,fileId:row.id,content,contentType};
     const key=await (variant==='original'?this.storage.putOriginal(object):variant==='preview'?this.storage.putPreview(object):this.storage.putNormalized(object));
     const saved=await this.storage.readObject({projectId,fileId:row.id,variant});
     if(!saved.content.equals(content)) throw missing();
     return key.objectKey;
   };
   try{
     const originalKey=await copy('original',source.mediaType);
     const previewKey=source.previewKey?await copy('preview','image/webp'):null;
     const normalizedKey=source.normalizedKey?await copy('normalized','text/plain; charset=utf-8'):null;
     return view(await this.files.publish(row,{originalKey,previewKey,normalizedKey}));
   }catch{
     await this.files.abortCopy(row);
     throw new BadRequestException('来源失效或复制校验失败，请重试。');
   }
 }
}
