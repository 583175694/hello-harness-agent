import { type ReactNode } from 'react';

import { useDocumentTheme } from '../../theme';
import { Toaster } from './sonner';

export function ToastProvider({ children }: { children: ReactNode }) {
  const theme = useDocumentTheme();
  return (
    <>
      {children}
      <Toaster theme={theme} />
    </>
  );
}
