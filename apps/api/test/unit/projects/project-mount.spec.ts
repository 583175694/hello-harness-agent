import {mkdtemp,mkdir,realpath,rm,symlink,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it,expect,vi} from 'vitest';
import {mountDirectory,removeMount,writeMount} from '../../../src/sandbox/project-mount';
it('rejects unsafe paths and symlinks and never overwrites mounted bytes',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'project-test-')));
 const id=crypto.randomUUID();
 try{
   vi.stubEnv('SANDBOX_PROJECT_MOUNT_ROOT','');
   await expect(mountDirectory(id)).rejects.toThrow();
   vi.stubEnv('SANDBOX_PROJECT_MOUNT_ROOT',root);
   const dir=await mountDirectory(id);
   await mkdir(dir);
   const data=Buffer.from('immutable');
   await symlink(root,join(dir,'outside'));
   await expect(writeMount(id,'outside','secret',data)).rejects.toThrow();
   for(const name of ['../secret','..','foo/bar','foo\\bar','\x00','/absolute'])await expect(writeMount(id,'f',name,data)).rejects.toThrow();
   await writeMount(id,'f','test.txt',data);
   await writeMount(id,'f','test.txt',data);
   await expect(writeMount(id,'f','test.txt',Buffer.from('overwrite'))).rejects.toThrow();
   expect(await readFile(join(dir,'f','test.txt'))).toEqual(data);
   await removeMount(id);await removeMount(id);
 }finally{vi.unstubAllEnvs();await rm(root,{recursive:true,force:true})}
});
