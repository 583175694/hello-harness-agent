import {BadRequestException,Body,Controller,Delete,Get,HttpCode,Inject,Param,Post,Query} from '@nestjs/common';
import {moveSessionSchema,saveProjectFileSchema} from '@harness/agent-protocol';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/auth.types';
import {ProjectLifecycleService} from './project-lifecycle.service';
import {ProjectAssetsService} from './project-assets.service';

@Controller('api/agent')
export class ProjectLifecycleController{
 constructor(@Inject(ProjectLifecycleService)private lifecycle:ProjectLifecycleService,@Inject(ProjectAssetsService)private assets:ProjectAssetsService){}
 @Post('sessions/:sid/project') @HttpCode(200)
 move(@CurrentUser()u:RequestUser,@Param('sid')sid:string,@Body()body:unknown){
   const parsed=moveSessionSchema.safeParse(body);
   if(!parsed.success)throw new BadRequestException();
   return this.lifecycle.move(u.id,sid,parsed.data.projectId);
 }
 @Get('projects/:id/artifacts')
 artifacts(@CurrentUser()u:RequestUser,@Param('id')id:string,@Query('before')before?:string){return this.assets.list(u.id,id,before)}
 @Get('projects/:id/sessions/:sid/sources')
 sources(@CurrentUser()u:RequestUser,@Param('id')id:string,@Param('sid')sid:string){return this.assets.sources(u.id,id,sid)}
 @Post('projects/:id/files/from-session')
 save(@CurrentUser()u:RequestUser,@Param('id')id:string,@Body()body:unknown){
   const parsed=saveProjectFileSchema.safeParse(body);
   if(!parsed.success)throw new BadRequestException('请指定会话文件或产物版本。');
   return this.assets.save(u.id,id,parsed.data);
 }
 @Delete('projects/:id') @HttpCode(202)
 remove(@CurrentUser()u:RequestUser,@Param('id')id:string){return this.lifecycle.remove(u.id,id)}
 @Get('project-deletions/:id')
 status(@CurrentUser()u:RequestUser,@Param('id')id:string){return this.lifecycle.status(u.id,id)}
 @Post('project-deletions/:id/retry') @HttpCode(202)
 retry(@CurrentUser()u:RequestUser,@Param('id')id:string){return this.lifecycle.status(u.id,id,true)}
}
