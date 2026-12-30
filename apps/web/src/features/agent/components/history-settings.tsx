import { useState, useEffect, useRef } from 'react';
import type { ProjectView, RetrievalSettings } from '@harness/agent-protocol';
import { retrievalSettings } from '../../../api/projects';
import { SettingsSwitch } from './mcp-settings-shared';

export function EffectiveMemory({
  mode,
  legacy,
}: {
  mode: ProjectView['memoryMode'];
  legacy: boolean;
}) {
  const [settings, set] = useState<RetrievalSettings>();
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    void retrievalSettings()
      .then((s) => {
        if (live) set(s);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, []);
  if (!settings)
    return (
      <p className="text-xs text-text-secondary">
        {error ? '暂时无法确认个人设置。' : '正在检查记忆设置…'}
      </p>
    );
  const history = !mode
    ? '旧版项目不引用历史'
    : !settings.historyAvailable
      ? '服务暂未开放历史引用'
      : !settings.historyEnabled
        ? '历史引用已关闭，可在「设置 → 记忆」开启'
        : !settings.attachmentAvailable
          ? '可引用聊天，附件服务暂未开放'
          : settings.attachmentEnabled
            ? '可引用聊天及已发送附件'
            : '可引用聊天，附件引用已关闭';
  const memory =
    mode === 'project_only' || (!mode && !legacy)
      ? '项目禁止读取个人记忆'
      : settings.memoryAvailable
        ? '允许读取个人记忆'
        : '个人记忆已关闭';
  return (
    <p className="text-xs text-text-secondary">
      {history}。{memory}。项目不会自动写入个人记忆。
    </p>
  );
}
export function HistorySettings() {
  const [current, set] = useState<RetrievalSettings>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const request = useRef<symbol | null>(null);
  async function load(id: symbol) {
    try {
      const settings = await retrievalSettings();
      if (id === request.current) set(settings);
    } catch {
      if (id === request.current) fail('无法加载历史引用设置。');
    }
  }
  useEffect(() => {
    const id = Symbol();
    request.current = id;
    void load(id);
    return () => {
      request.current = null;
    };
  }, []);
  async function change(next: RetrievalSettings) {
    const id = Symbol();
    request.current = id;
    wait(true);
    fail('');
    try {
      const settings = await retrievalSettings(next);
      if (id === request.current) set(settings);
    } catch (e) {
      if (id !== request.current) return;
      fail(e instanceof Error ? e.message : '更新失败');
      await load(id);
    } finally {
      if (id === request.current) wait(false);
    }
  }
  return (
    <section className="settings-dialog__memory-card" aria-label="历史引用">
      {error && <p role="alert">{error}</p>}
      {current &&
        (['historyEnabled', 'attachmentEnabled'] as const).map((key, i) => {
          const label = i ? '查找聊天附件' : '引用历史聊天';
          const available = current.historyAvailable && (!i || current.attachmentAvailable);
          return (
            <div key={key} className="settings-dialog__memory-toggle">
              <div className="settings-dialog__memory-toggle-text">
                <span className="settings-dialog__memory-toggle-label">{label}</span>
                <span className="settings-dialog__memory-toggle-desc">
                  {!available
                    ? '服务暂未开放。'
                    : i
                      ? '允许按聊天范围读取已发送附件的正文。关闭历史引用时同时停用。'
                      : '普通聊天与默认项目可双向参考已有聊天。仅限项目内的聊天只在本项目相互引用。关闭不会删除已生成的消息。'}
                </span>
              </div>
              <SettingsSwitch
                label={label}
                checked={current[key] && available && (!i || current.historyEnabled)}
                disabled={busy || !available || (!!i && !current.historyEnabled)}
                onCheckedChange={(v) => void change({ ...current, [key]: v })}
              />
            </div>
          );
        })}
    </section>
  );
}
