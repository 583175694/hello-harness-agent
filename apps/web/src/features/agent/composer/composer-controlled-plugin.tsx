import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { useLayoutEffect, useRef } from 'react';

import {
  $clearComposerEditor,
  $extractComposerDocument,
  $setComposerPlainText,
  $stripComposerPlainTextPreservingSkills,
} from './skill-editor-utils';

export function ComposerControlledPlugin({
  resetKey,
  seedPlainText,
}: {
  resetKey: number;
  seedPlainText: string;
}) {
  const [editor] = useLexicalComposerContext();
  const lastResetKeyRef = useRef(-1);

  useLayoutEffect(() => {
    if (resetKey === lastResetKeyRef.current) return;
    const isInitialMount = lastResetKeyRef.current === -1;
    lastResetKeyRef.current = resetKey;

    // 首次挂载且无草稿时无需触发 Lexical update，避免无谓重排并防止页面加载时自动聚焦。
    if (isInitialMount && resetKey === 0 && !seedPlainText.trim()) {
      return;
    }

    const shouldSelect = !isInitialMount;
    editor.update(() => {
      const { skillNames } = $extractComposerDocument();
      if (seedPlainText.trim()) {
        $setComposerPlainText(seedPlainText, shouldSelect);
        return;
      }
      // 仅清空纯文本时保留已有 Skill chip，避免 reset 误伤。
      if (skillNames.length > 0) {
        $stripComposerPlainTextPreservingSkills();
        return;
      }
      $clearComposerEditor(shouldSelect);
    });
  }, [editor, resetKey, seedPlainText]);

  return null;
}
