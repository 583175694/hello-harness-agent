import { createContext, useContext, type ComponentType } from "react";

export type AgentPanelSlotProps = {
    projectId: string;
    clientId: string;
    onClose: () => void;
};

const AgentPanelSlotContext = createContext<ComponentType<AgentPanelSlotProps> | null>(null);

export const AgentPanelSlotProvider = AgentPanelSlotContext.Provider;

export function useAgentPanelSlot() {
    return useContext(AgentPanelSlotContext);
}
