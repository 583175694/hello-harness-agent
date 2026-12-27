import { AgentSessionPort } from './AgentSessionPort';
import { PreviewAgentSessionPort } from '../preview/PreviewAgentSessionPort';
import { CoreAgentSessionPort } from '../core/CoreAgentSessionPort';

/** 默认使用真实服务，只有演示场景使用 Preview。 */
export class AgentSessionPortModule {
  static make(resMgr: resourceManager.ResourceManager, useCorePort: boolean = true): AgentSessionPort {
    if (useCorePort) {
      return new CoreAgentSessionPort();
    }
    return new PreviewAgentSessionPort(resMgr);
  }
}
