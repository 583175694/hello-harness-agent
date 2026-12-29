import { z } from 'zod';
import { sessionSummarySchema } from '../sessions/contracts.js';

export const memoryModeSchema = z.enum(['default', 'project_only']);
export const retrievalSettingsSchema = z.object({
  historyEnabled: z.boolean(),
  attachmentEnabled: z.boolean(),
  settingsVersion: z.number().int().positive(),
  historyAvailable: z.boolean(),
  attachmentAvailable: z.boolean(),
  memoryAvailable: z.boolean(),
});
export const updateRetrievalSettingsSchema = retrievalSettingsSchema
  .pick({ historyEnabled: true, attachmentEnabled: true, settingsVersion: true })
  .strict();
export type RetrievalSettings = z.infer<typeof retrievalSettingsSchema>;
export const createProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).optional(),
    instructions: z.string().max(8000).optional(),
    icon: z.string().max(64).nullable().optional(),
    color: z.string().max(32).nullable().optional(),
    memoryMode: memoryModeSchema.optional(),
    useUserMemory: z.boolean().optional(),
  })
  .strict();
export const updateProjectSchema = createProjectSchema
  .partial()
  .extend({
    expectedPolicyVersion: z.number().int().positive().optional(),
    isArchived: z.boolean().optional(),
  })
  .strict();
export const projectSchema = createProjectSchema.required().extend({
  id: z.string(),
  memoryMode: memoryModeSchema.nullable().optional(),
  policyVersion: z.number().int().positive().optional(),
  contextVersion: z.number().int(),
  isArchived: z.boolean(),
  lastActivityAt: z.string().datetime(),
  sessionCount: z.number(),
  fileCount: z.number(),
});
export const projectFileSchema = z.object({
  sourceKind: z.enum(['upload', 'text', 'message', 'session_file', 'artifact']).optional(),
  sourceAvailable: z.boolean().optional(),
  sourceSessionId: z.string().optional(),
  id: z.string(),
  projectId: z.string(),
  fileName: z.string(),
  fileKind: z.string(),
  size: z.number(),
  status: z.enum(['processing', 'ready', 'failed', 'rejected']),
  retryable: z.boolean(),
  errorCode: z.string().nullable(),
  hasReadableText: z.boolean(),
  lineCount: z.number().nullable(),
  pageCount: z.number().nullable(),
});
export const projectListSchema = z.object({
  projects: z.array(projectSchema),
  nextBefore: z.string().nullable(),
});
export const projectSessionsSchema = z.object({
  sessions: z.array(sessionSummarySchema),
  nextBefore: z.string().nullable(),
});
export const projectFilesSchema = z.object({
  files: z.array(projectFileSchema),
  nextBefore: z.string().nullable(),
});
export const projectFilePageSchema = z
  .object({ offset: z.number().int().min(0).max(50).optional() })
  .strict();
export type ProjectView = z.infer<typeof projectSchema>;
export type ProjectFileView = z.infer<typeof projectFileSchema>;
export type CreateProject = z.infer<typeof createProjectSchema>;
export type UpdateProject = z.infer<typeof updateProjectSchema>;
export const projectContextSchema = z.object({
  latest: z
    .object({
      memoryMode: memoryModeSchema.nullable().optional(),
      policyVersion: z.number().optional(),
      sources: z
        .array(
          z.union([
            z.object({ available: z.literal(false) }),
            z.object({
              available: z.literal(true),
              label: z.string().optional(),
              projectName: z.string().optional(),
              sessionId: z.string(),
              title: z.string(),
              messageId: z.string(),
              role: z.enum(['user', 'assistant']),
              stage: z.enum(['history', 'discovered', 'read']),
              cited: z.boolean(),
              line: z.number().optional(),
            }),
          ]),
        )
        .optional(),
      projectContextVersion: z.number().nullable(),
      projectFileIds: z.array(z.string()),
      readProjectFileIds: z.array(z.string()),
      stagedProjectFileIds: z.array(z.string()).default([]),
    })
    .nullable(),
});

const workspaceId = z.string().min(1).max(128);
export const moveSessionSchema = z.object({ projectId: workspaceId.nullable() }).strict();
export const moveResultSchema = moveSessionSchema.extend({
  sessionId: workspaceId,
  status: z.enum(['completed', 'retry']),
});
export const saveProjectFileSchema = z
  .object({
    sessionId: workspaceId,
    idempotencyKey: workspaceId,
    fileId: workspaceId.optional(),
    artifactId: workspaceId.optional(),
    versionNumber: z.number().int().positive().optional(),
    reportId: workspaceId.optional(),
  })
  .strict()
  .refine((v) =>
    v.artifactId ? !!v.versionNumber && !v.fileId : !!v.fileId && !v.versionNumber && !v.reportId,
  );
export type SaveProjectFile = z.infer<typeof saveProjectFileSchema>;
export const projectArtifactsSchema = z.object({
  artifacts: z.array(
    z.object({
      seriesId: workspaceId,
      sessionId: workspaceId,
      artifactId: workspaceId,
      versionNumber: z.number(),
      fileName: z.string(),
      reportId: workspaceId.nullable(),
      title: z.string(),
      updatedAt: z.string(),
    }),
  ),
  nextBefore: z.string().nullable(),
});
export const projectSourcesSchema = z.object({
  files: z.array(
    z.object({
      fileId: workspaceId,
      fileName: z.string(),
      artifactId: workspaceId.nullable(),
      versionNumber: z.number().nullable(),
      reportId: workspaceId.nullable(),
    }),
  ),
});
export const projectDeletionSchema = z.object({
  deletionId: workspaceId,
  projectId: workspaceId,
  status: z.enum(['deleting', 'cleaning', 'completed', 'failed']),
  deletedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  attempts: z.number(),
  lastError: z.string().nullable(),
});
export const stageProjectFilesSchema = z
  .object({ fileIds: z.array(workspaceId).min(1).max(50) })
  .strict();

export const projectIcons = ['folder', 'book', 'code', 'chart', 'briefcase', 'globe'] as const;
export const projectColors = ['default', 'blue', 'green', 'orange', 'purple', 'rose'] as const;
const markdownSource = z
  .object({
    title: z.string().trim().min(1).max(120),
    idempotencyKey: workspaceId,
  })
  .strict();
export const projectTextSchema = markdownSource.extend({
  text: z.string().refine((value) => !!value.trim() && !value.includes('\0')),
});
export const projectMessageSchema = markdownSource.extend({
  sessionId: workspaceId,
  messageId: workspaceId,
});
export type ProjectText = z.infer<typeof projectTextSchema>;
export type ProjectMessage = z.infer<typeof projectMessageSchema>;
export const projectNameKey = (name: string) => name.normalize('NFC').toLowerCase();
