import { UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

import { getSharedHarmonyMobileEngine } from '../core/CoreAgentSessionPort';

export default class EntryAbility extends UIAbility {
  private suspended: boolean = false;

  onBackground(): void {
    this.suspended = true;
    getSharedHarmonyMobileEngine().onAppBackground();
  }

  onForeground(): void {
    if (!this.suspended) return;
    this.suspended = false;
    void getSharedHarmonyMobileEngine().onAppForeground().catch(() => {});
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/PreviewChatPage', (err) => {
      if (err.code) {
        console.error(`loadContent failed: ${JSON.stringify(err)}`);
      }
    });
  }
}
