import {
  retrievalSettingsSchema,
  type RetrievalSettings,
  type ProjectText,
  type ProjectMessage,
  projectSchema,
  moveResultSchema,
  projectArtifactsSchema,
  projectSourcesSchema,
  projectDeletionSchema,
  projectFileSchema,
  type SaveProjectFile,
  projectListSchema,
  projectFilesSchema,
  projectSessionsSchema,
  projectContextSchema,
  createSessionResponseSchema,
  type CreateProject,
  type UpdateProject,
} from '@harness/agent-protocol';
const agent = (import.meta.env.VITE_API_BASE_URL ?? '') + '/api/agent';
const root = agent + '/projects';
async function request(
  path: string,
  method = 'GET',
  body?: unknown,
  base = root,
): Promise<unknown> {
  const response = await fetch(base + path, {
    method,
    credentials: 'include',
    ...(body instanceof FormData
      ? { body }
      : body
        ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }
        : {}),
  }).catch(() => {
    throw new Error('无法连接服务器，请检查网络后重试。');
  });
  const value = await response.json();
  if (!response.ok && value.code === 'DUPLICATE_NAME') throw new DuplicateNameError(value.detail);
  if (response.status === 409 && method === 'PATCH')
    throw new PolicyConflict(value.detail ?? '设置已变化，请重新确认。');
  if (!response.ok) throw new Error(value.detail ?? '项目操作失败，请稍后重试。');
  return value;
}
export class PolicyConflict extends Error {}
export async function retrievalSettings(next?: RetrievalSettings) {
  return retrievalSettingsSchema.parse(
    await request(
      '/retrieval-settings',
      next ? 'PATCH' : 'GET',
      next
        ? {
            historyEnabled: next.historyEnabled,
            attachmentEnabled: next.attachmentEnabled,
            settingsVersion: next.settingsVersion,
          }
        : undefined,
      agent,
    ),
  );
}
export class DuplicateNameError extends Error {}
export const projects = {
  saveMarkdown: async (id: string, data: ProjectText | ProjectMessage) =>
    projectFileSchema.parse(
      await request(
        '/' + id + '/files/' + ('text' in data ? 'from-text' : 'from-message'),
        'POST',
        data,
      ),
    ),
  move: async (sid: string, projectId: string | null) =>
    moveResultSchema.parse(
      await request('/sessions/' + sid + '/project', 'POST', { projectId }, agent),
    ),
  artifacts: async (id: string, before = '') =>
    projectArtifactsSchema.parse(
      await request('/' + id + '/artifacts?before=' + encodeURIComponent(before)),
    ),
  sources: async (id: string, sid: string) =>
    projectSourcesSchema.parse(await request('/' + id + '/sessions/' + sid + '/sources')).files,
  saveFile: async (id: string, data: SaveProjectFile) =>
    projectFileSchema.parse(await request('/' + id + '/files/from-session', 'POST', data)),
  erase: async (id: string) => projectDeletionSchema.parse(await request('/' + id, 'DELETE')),
  deletion: async (id: string, retry = false) =>
    projectDeletionSchema.parse(
      await request(
        '/project-deletions/' + id + (retry ? '/retry' : ''),
        retry ? 'POST' : 'GET',
        undefined,
        agent,
      ),
    ),
  list: async (archived: boolean, before = '') =>
    projectListSchema.parse(
      await request('?archived=' + archived + '&before=' + encodeURIComponent(before)),
    ),
  get: async (id: string) => projectSchema.parse(await request('/' + id)),
  create: async (data: CreateProject) => projectSchema.parse(await request('', 'POST', data)),
  update: async (id: string, data: UpdateProject) =>
    projectSchema.parse(await request('/' + id, 'PATCH', data)),
  sessions: async (id: string, before = '') =>
    projectSessionsSchema.parse(
      await request('/' + id + '/sessions?before=' + encodeURIComponent(before)),
    ),
  context: async (id: string, sid: string) =>
    projectContextSchema.parse(await request('/' + id + '/sessions/' + sid + '/context')),
  createSession: async (id: string, title: string) =>
    createSessionResponseSchema.parse(await request('/' + id + '/sessions', 'POST', { title }))
      .session,
  files: async (id: string) => {
    const files = [];
    let before: string | null = '';
    do {
      const page = projectFilesSchema.parse(
        await request(
          '/' + id + '/files' + (before ? '?before=' + encodeURIComponent(before) : ''),
        ),
      );
      files.push(...page.files);
      before = page.nextBefore;
    } while (before);
    return files;
  },
  upload: (id: string, file: File, allowDuplicate = false) => {
    const form = new FormData();
    form.append('onDuplicate', allowDuplicate ? 'allow' : 'reject');
    form.append('file', file);
    return request('/' + id + '/files', 'POST', form);
  },
  remove: (id: string, fid: string) => request('/' + id + '/files/' + fid, 'DELETE'),
  retry: (id: string, fid: string) => request('/' + id + '/files/' + fid + '/retry', 'POST'),
  content: (id: string, fid: string, preview: boolean) =>
    root + '/' + id + '/files/' + fid + '/content/' + (preview ? 'preview' : 'original'),
};
