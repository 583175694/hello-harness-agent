import { createContext, useContext } from 'react';

type ChainContextValue = {
  open: boolean;
  setOpen: (open: boolean, userInitiated?: boolean) => void;
};

export const ChainContext = createContext<ChainContextValue | null>(null);

export function useChainOpen() {
  return useContext(ChainContext)?.open ?? true;
}

export function useChain(): ChainContextValue {
  const value = useContext(ChainContext);
  if (!value) throw new Error('ChainOfThought components must be nested inside ChainOfThought.');
  return value;
}
