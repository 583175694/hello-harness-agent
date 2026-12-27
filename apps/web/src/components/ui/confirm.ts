import { createContext, useContext } from 'react';

export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

export type ConfirmContextValue = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<ConfirmContextValue | null>(null);

export function useConfirm(): ConfirmContextValue {
  const value = useContext(ConfirmContext);
  if (!value) {
    throw new Error('useConfirm 必须在 ConfirmProvider 内使用');
  }
  return value;
}

/** 退出登录等场景复用的确认文案 */
export const LOGOUT_CONFIRM: ConfirmOptions = {
  title: '退出登录',
  description: '确定退出登录？你的会话仍保存在该账号下，再次登录后可继续查看。',
  confirmLabel: '退出登录',
  cancelLabel: '取消',
  destructive: true,
};
