import { Global, Module } from '@nestjs/common';
import { createExtensionRegistry, type ExtensionRegistry } from '@harness/agent-extension';
import { createMarketExtension } from '@harness/market';

export const AGENT_EXTENSION_REGISTRY = Symbol('AGENT_EXTENSION_REGISTRY');

@Global()
@Module({
  providers: [
    {
      provide: AGENT_EXTENSION_REGISTRY,
      useFactory: (): ExtensionRegistry => {
        const extensions =
          process.env.DISABLE_MARKET_EXTENSION === 'true' ? [] : [createMarketExtension()];
        return createExtensionRegistry(extensions);
      },
    },
  ],
  exports: [AGENT_EXTENSION_REGISTRY],
})
export class ExtensionsModule {}
