import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { builtinCallScripts } from '../../../../packages/infinite-canvas/model-runtime/dist/call-scripts/builtin.js';
import { executeModel } from '../../../../packages/infinite-canvas/model-runtime/dist/execute.js';

const modelRuntimeRequire = createRequire(
  path.resolve(process.cwd(), '../../packages/infinite-canvas/model-runtime/package.json'),
);
const axiosPkgDir = path.dirname(modelRuntimeRequire.resolve('axios/package.json'));
let axios: { request: (config: Record<string, unknown>) => Promise<unknown> };

beforeAll(async () => {
  axios = (await import(pathToFileURL(path.join(axiosPkgDir, 'index.js')).href)).default;
});

function createHost() {
  return {
    mapUrl: (url: string) => url,
    toBlob: vi.fn(),
    toDataUrl: vi.fn(),
    toPublicUrl: vi.fn(async (url: string) => url),
    proxied: () => false,
  };
}

describe('MiniMax call scripts (hailuo-image & hailuo-video)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers both hailuo-image and hailuo-video in builtinCallScripts', () => {
    const imageScript = builtinCallScripts.find((s) => s.id === 'hailuo-image');
    const videoScript = builtinCallScripts.find((s) => s.id === 'hailuo-video');
    expect(imageScript?.capability).toBe('image');
    expect(videoScript?.capability).toBe('video');
  });

  it('hailuo-image sends /v1/image_generation and parses data.image_urls', async () => {
    const script = builtinCallScripts.find((s) => s.id === 'hailuo-image')!;
    const reqSpy = vi.spyOn(axios, 'request').mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {},
      data: {
        id: 'req-1',
        data: { image_urls: ['https://media.cdn.minimax.cn/test.jpeg'] },
        base_resp: { status_code: 0, status_msg: 'success' },
      },
    } as never);

    const result = await executeModel(
      {
        action: 'image',
        call: { scriptId: script.id, script: script.source },
        config: {
          baseUrl: 'https://api.minimaxi.com',
          apiKey: 'test-key',
          model: 'image-01',
          format: 'openai',
        },
        scripts: { scripts: [], removedBuiltinIds: [], pluginScripts: [] },
        prompt: 'a red apple',
        options: { size: '512x512', count: 1 },
      },
      createHost() as never,
    );

    expect(result).toEqual(['https://media.cdn.minimax.cn/test.jpeg']);
    expect(reqSpy).toHaveBeenCalledOnce();
    const reqArg = reqSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(reqArg.url).toBe('https://api.minimaxi.com/v1/image_generation');
    expect(reqArg.method).toBe('post');
    expect(reqArg.data).toMatchObject({
      model: 'image-01',
      prompt: 'a red apple',
      width: 512,
      height: 512,
      n: 1,
      response_format: 'url',
      prompt_optimizer: false,
    });
  });

  it('hailuo-image supports data.image_base64 fallback and surfaces base_resp errors', async () => {
    const script = builtinCallScripts.find((s) => s.id === 'hailuo-image')!;
    vi.spyOn(axios, 'request').mockResolvedValueOnce({
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {},
      data: {
        data: { image_base64: ['YWJj'] },
        base_resp: { status_code: 0, status_msg: 'success' },
      },
    } as never);
    const b64Result = await executeModel(
      {
        action: 'image',
        call: { scriptId: script.id, script: script.source },
        config: {
          baseUrl: 'https://api.minimaxi.com/v1',
          apiKey: 'test-key',
          model: 'image-01',
          format: 'openai',
        },
        scripts: { scripts: [], removedBuiltinIds: [], pluginScripts: [] },
        prompt: 'a blue sky',
        options: { ratio: '16:9', count: 1 },
      },
      createHost() as never,
    );
    expect(b64Result).toEqual(['data:image/png;base64,YWJj']);

    vi.spyOn(axios, 'request').mockResolvedValueOnce({
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {},
      data: {
        base_resp: { status_code: 1004, status_msg: 'login fail' },
      },
    } as never);
    await expect(
      executeModel(
        {
          action: 'image',
          call: { scriptId: script.id, script: script.source },
          config: {
            baseUrl: 'https://api.minimaxi.com',
            apiKey: 'bad-key',
            model: 'image-01',
            format: 'openai',
          },
          scripts: { scripts: [], removedBuiltinIds: [], pluginScripts: [] },
          prompt: 'fail',
          options: { count: 1 },
        },
        createHost() as never,
      ),
    ).rejects.toThrow();
  });

  it('hailuo-video creates task, queries completed, and retrieves download_url', async () => {
    const script = builtinCallScripts.find((s) => s.id === 'hailuo-video')!;
    const reqSpy = vi
      .spyOn(axios, 'request')
      .mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {},
        data: {
          task_id: '479626423230997',
          base_resp: { status_code: 0, status_msg: 'success' },
        },
      } as never)
      .mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {},
        data: {
          task_id: '479626423230997',
          status: 'Success',
          file_id: 'file-999',
          base_resp: { status_code: 0, status_msg: 'success' },
        },
      } as never)
      .mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {},
        data: {
          file: { download_url: 'https://media.cdn.minimax.cn/video.mp4' },
          base_resp: { status_code: 0, status_msg: 'success' },
        },
      } as never);

    const created = await executeModel(
      {
        action: 'video',
        call: { scriptId: script.id, script: script.source },
        config: {
          baseUrl: 'https://api.minimaxi.com',
          apiKey: 'test-key',
          model: 'MiniMax-Hailuo-2.3',
          format: 'openai',
        },
        scripts: { scripts: [], removedBuiltinIds: [], pluginScripts: [] },
        prompt: 'a red apple rotating slowly',
        options: { seconds: '6', resolution: '768p' },
      },
      createHost() as never,
    );
    expect(created).toEqual({ id: '479626423230997' });

    const queried = await executeModel(
      {
        action: 'video-query',
        taskId: '479626423230997',
        call: { scriptId: script.id, script: script.source },
        config: {
          baseUrl: 'https://api.minimaxi.com',
          apiKey: 'test-key',
          model: 'MiniMax-Hailuo-2.3',
          format: 'openai',
        },
        scripts: { scripts: [], removedBuiltinIds: [], pluginScripts: [] },
        prompt: '',
        options: {},
      },
      createHost() as never,
    );
    expect(queried).toEqual({
      status: 'completed',
      result: {
        mimeType: 'video/mp4',
        url: 'https://media.cdn.minimax.cn/video.mp4',
      },
    });
    expect(reqSpy).toHaveBeenCalledTimes(3);
  });

  it('hailuo-video maps 720p to 768P and clamps 1080p duration to 6s', async () => {
    const script = builtinCallScripts.find((s) => s.id === 'hailuo-video')!;
    const reqSpy = vi.spyOn(axios, 'request').mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {},
      data: {
        task_id: 'task-mapped',
        base_resp: { status_code: 0, status_msg: 'success' },
      },
    } as never);

    await executeModel(
      {
        action: 'video',
        call: { scriptId: script.id, script: script.source },
        config: {
          baseUrl: 'https://api.minimaxi.com',
          apiKey: 'test-key',
          model: 'MiniMax-Hailuo-2.3',
          format: 'openai',
        },
        scripts: { scripts: [], removedBuiltinIds: [], pluginScripts: [] },
        prompt: 'banana',
        options: { seconds: '6', resolution: '720p' },
      },
      createHost() as never,
    );
    expect((reqSpy.mock.calls[0]?.[0] as Record<string, unknown>).data).toMatchObject({
      resolution: '768P',
      duration: 6,
    });

    await executeModel(
      {
        action: 'video',
        call: { scriptId: script.id, script: script.source },
        config: {
          baseUrl: 'https://api.minimaxi.com',
          apiKey: 'test-key',
          model: 'MiniMax-Hailuo-2.3',
          format: 'openai',
        },
        scripts: { scripts: [], removedBuiltinIds: [], pluginScripts: [] },
        prompt: 'banana',
        options: { seconds: '10', resolution: '1080p' },
      },
      createHost() as never,
    );
    expect((reqSpy.mock.calls[1]?.[0] as Record<string, unknown>).data).toMatchObject({
      resolution: '1080P',
      duration: 6,
    });
  });
});
