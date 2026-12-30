import { RichPart, chartFraction } from '../core/RichMessage';
import { HarnessColors } from '../coreui/HarnessColors';
import { HarnessLayout } from '../coreui/HarnessLayout';
import { AppToast } from '../coreui/AppFeedback';
import { HarnessRoundedCopyIcon, HarnessThumbDownIcon, HarnessThumbUpIcon } from '../coreui/HarnessVectorIcons';
import { ChatMarkdown } from '../coreui/ChatMarkdown';
import { StreamingChatMarkdown } from '../coreui/StreamingChatMarkdown';
import { PreviewLocalPreferences } from './PreviewLocalPreferences';
import { ArtifactCardRow, ChatLine, UserAttachmentRow } from './PreviewModels';
import { AssistantProcessTimeline } from './ProcessTimeline';
import { HarnessAgentHttp } from '../core/HarnessAgentHttp';
import { pasteboard } from '@kit.BasicServicesKit';
import { image } from '@kit.ImageKit';

/** Pattern：UserMessageBubble */
@Component
export struct UserMessageBubble {
  @Prop text: string = '';
  @Prop attachments: UserAttachmentRow[] = [];
  @Prop fontSize: number = PreviewLocalPreferences.contentFontSize;
  @Prop useDark: boolean = false;

  private imageAttachments(): UserAttachmentRow[] {
    return this.attachments.filter((item: UserAttachmentRow) => isImageAttachment(item));
  }

  private fileAttachments(): UserAttachmentRow[] {
    return this.attachments.filter((item: UserAttachmentRow) => !isImageAttachment(item));
  }

  build() {
    Row() {
      Blank().layoutWeight(1)
      Column({ space: 8 }) {
        if (this.attachments.length > 0) {
          Column({ space: 8 }) {
            if (this.imageAttachments().length > 0) {
              Row({ space: 8 }) {
                ForEach(this.imageAttachments(), (item: UserAttachmentRow) => {
                  UserAttachmentThumbnail({ item, useDark: this.useDark })
                }, (item: UserAttachmentRow) => item.fileId.length > 0 ? item.fileId : item.fileName)
              }
            }
            ForEach(this.fileAttachments(), (item: UserAttachmentRow) => {
              Row({ space: 8 }) {
                Text(fileExtensionLabel(item.fileName))
                  .fontSize(9)
                  .fontWeight(FontWeight.Bold)
                  .fontColor(HarnessColors.linkText(this.useDark))
                  .width(28)
                  .height(28)
                  .textAlign(TextAlign.Center)
                  .backgroundColor(HarnessColors.canvas(this.useDark))
                  .borderRadius(4)
                Text(item.fileName)
                  .fontSize(13)
                  .fontColor(HarnessColors.primaryText(this.useDark))
                  .maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
              }
              .padding({ left: 8, right: 8, top: 6, bottom: 6 })
              .backgroundColor(HarnessColors.surface(this.useDark))
              .borderRadius(8)
            }, (item: UserAttachmentRow) => item.fileId.length > 0 ? item.fileId : item.fileName)
          }
          .alignItems(HorizontalAlign.End)
        }
        if (this.text.trim().length > 0) {
          ChatMarkdown({ markdown: this.text, fontSize: this.fontSize, useDark: this.useDark, compact: true })
        }
      }
      .padding({
        left: HarnessLayout.CHAT_BUBBLE_PADDING_HORIZONTAL,
        right: HarnessLayout.CHAT_BUBBLE_PADDING_HORIZONTAL,
        top: HarnessLayout.CHAT_BUBBLE_PADDING_VERTICAL,
        bottom: HarnessLayout.CHAT_BUBBLE_PADDING_VERTICAL,
      })
      .backgroundColor(HarnessColors.userBubbleBg(this.useDark))
      .borderRadius(HarnessLayout.BUBBLE_RADIUS)
      .constraintSize({ maxWidth: '82%' })
      .alignItems(HorizontalAlign.End)
    }
    .width('100%')
    .padding({ top: HarnessLayout.CHAT_TURN_VERTICAL_PADDING, bottom: HarnessLayout.CHAT_TURN_VERTICAL_PADDING })
  }
}

/** Pattern：AssistantTurnContent（Process + 流式/Markdown/纯文本） */
@Component
export struct AssistantTurnContent {
  @Prop line: ChatLine = { role: 'assistant', text: '', process: [] };
  @Prop streaming: boolean = false;
  @Prop fontSize: number = PreviewLocalPreferences.contentFontSize;
  @Prop useDark: boolean = false;
  @Prop reduceMotion: boolean = PreviewLocalPreferences.reduceMotion;
  onOpenWorkbenchStep: (toolCallId: string) => void = () => {
  };
  @Prop canRegenerate: boolean = false;
  onReply: (action: string) => void = () => {};
  onOpenArtifact: (artifact: ArtifactCardRow) => void = () => {
  };

  private hasProcess(): boolean {
    return this.line.process.length > 0;
  }

  private trimmedPending(): string {
    const raw = this.line.pendingText ?? '';
    return raw.trim();
  }

  private trimmedFinal(): string {
    const raw = this.line.finalText ?? '';
    return raw.trim();
  }

  private hasVisibleOutput(): boolean {
    return this.trimmedPending().length > 0 || this.trimmedFinal().length > 0;
  }

  private deliveryExtraTop(): number {
    return this.hasProcess() ? HarnessLayout.CHAT_ASSISTANT_DELIVERY_EXTRA_TOP : 0;
  }

  private finalOutputVisible(): boolean {
    return this.hasVisibleOutput() || (!this.streaming && this.line.text.length > 0);
  }

  @Builder
  deliveryBlocks(followsProcess: boolean, pending: string, finalPart: string) {
    if (pending.length > 0) {
      StreamingChatMarkdown({
        markdown: pending,
        fontSize: this.fontSize,
        useDark: this.useDark,
        followsProcessTimeline: followsProcess && finalPart.length === 0,
      })
        .width('100%')
    }
    if (finalPart.length > 0) {
      StreamingChatMarkdown({
        markdown: finalPart,
        fontSize: this.fontSize,
        useDark: this.useDark,
        followsProcessTimeline: followsProcess && pending.length === 0,
      })
        .width('100%')
    }
  }

  build() {
    Column({ space: HarnessLayout.CHAT_ASSISTANT_SECTION_GAP }) {
      if (this.hasProcess() || this.streaming) {
        AssistantProcessTimeline({
          blocks: this.line.process,
          running: this.streaming,
          finalOutputVisible: this.finalOutputVisible(),
          useDark: this.useDark,
          reduceMotion: this.reduceMotion,
          onOpenWorkbench: this.onOpenWorkbenchStep,
        })
      }
      if ((this.line.richParts?.length ?? 0) > 0) {
        ForEach(this.line.richParts ?? [], (part: RichPart) => {
          if (part.title.length > 0) {
            ReplyResultCard({ part: part, useDark: this.useDark, onTool: this.onOpenWorkbenchStep })
          } else if (part.text.length > 0) {
            if (this.streaming) {
              StreamingChatMarkdown({ markdown: part.text, fontSize: this.fontSize, useDark: this.useDark,
                followsProcessTimeline: this.hasProcess() })
            } else {
              ChatMarkdown({ markdown: part.text, fontSize: this.fontSize, useDark: this.useDark,
                followsProcessTimeline: this.hasProcess() })
            }
          }
        }, (part: RichPart, index: number) => `${index}:${part.title}:${part.text}:${part.points.length}`)
      } else if (this.streaming) {
        if (this.hasVisibleOutput()) {
          Column({ space: HarnessLayout.CHAT_ASSISTANT_SECTION_GAP }) {
            this.deliveryBlocks(this.hasProcess(), this.trimmedPending(), this.trimmedFinal())
          }
          .width('100%')
          .padding({ top: this.deliveryExtraTop() })
        } else if (this.line.process.length === 0) {
          Text('正在思考')
            .fontSize(this.fontSize)
            .fontColor(HarnessColors.secondaryText(this.useDark))
            .width('100%')
        }
      } else {
        Column({ space: HarnessLayout.CHAT_ASSISTANT_SECTION_GAP }) {
          ChatMarkdown({
            markdown: this.line.text,
            fontSize: this.fontSize,
            useDark: this.useDark,
            followsProcessTimeline: this.hasProcess(),
          })
            .width('100%')
        }
        .width('100%')
        .padding({ top: this.deliveryExtraTop() })
      }
      if (this.line.artifacts !== undefined && this.line.artifacts.length > 0) {
        Column({ space: 8 }) {
          ForEach(this.line.artifacts, (artifact: ArtifactCardRow) => {
            ArtifactCard({ artifact: artifact, useDark: this.useDark, onOpen: this.onOpenArtifact })
          }, (artifact: ArtifactCardRow) => artifact.artifactId)
        }
        .width('100%')
      }
      if (!this.streaming && this.line.deliveryStatus !== 'streaming' && (this.line.text.trim().length > 0 || this.canRegenerate)) {
        Row({ space: 14 }) {
          if (this.line.text.trim().length > 0) {
            Row() {
              HarnessRoundedCopyIcon({ color: HarnessColors.mutedText(this.useDark), size: 17 })
            }
            .padding(4)
            .onClick(() => {
              try {
                const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN,
                this.line.richParts?.length ? this.line.richParts.map((part) => part.text || part.title).join('\n') : this.line.text);
                pasteboard.getSystemPasteboard().setData(data);
                AppToast.show('已复制到剪贴板');
              } catch (_e) {
              }
            })
          }
          if ((this.line.id ?? '').startsWith('message:')) {
            Row() {
              HarnessThumbUpIcon({ color: HarnessColors.mutedText(this.useDark), size: 17 })
            }
            .padding(4)
            .onClick(() => this.onReply('up'))

            Row() {
              HarnessThumbDownIcon({ color: HarnessColors.mutedText(this.useDark), size: 17 })
            }
            .padding(4)
            .onClick(() => this.onReply('down'))
            Text('撤销反馈').fontSize(12).fontColor(HarnessColors.mutedText(this.useDark))
              .onClick(() => this.onReply('clear'))
            if (this.canRegenerate) {
              Text(this.line.deliveryStatus === 'failed' ? '重试' : '重新生成').fontSize(13)
                .fontColor(HarnessColors.primaryText(this.useDark))
                .onClick(() => this.onReply('regenerate'))
            }
          }
        }
        .alignItems(VerticalAlign.Center)
      }
    }
    .width('100%')
    .padding({
      top: HarnessLayout.CHAT_TURN_VERTICAL_PADDING,
      bottom: HarnessLayout.CHAT_TURN_VERTICAL_PADDING,
    })
    .alignItems(HorizontalAlign.Start)
  }
}

/** Pattern：ConversationTurnRow */
@Component
export struct ConversationTurnRow {
  @Prop line: ChatLine = { role: 'user', text: '', process: [] };
  @Prop streamingTail: boolean = false;
  @Prop fontSize: number = PreviewLocalPreferences.contentFontSize;
  @Prop useDark: boolean = false;
  @Prop reduceMotion: boolean = PreviewLocalPreferences.reduceMotion;
  onOpenWorkbenchStep: (toolCallId: string) => void = () => {
  };
  @Prop canRegenerate: boolean = false;
  onReply: (action: string) => void = () => {};
  onOpenArtifact: (artifact: ArtifactCardRow) => void = () => {
  };

  build() {
    if (this.line.role === 'user') {
      UserMessageBubble({
        text: this.line.text,
        attachments: this.line.attachments ?? [],
        fontSize: this.fontSize,
        useDark: this.useDark,
      })
    } else {
      AssistantTurnContent({
        line: this.line,
        streaming: this.streamingTail,
        fontSize: this.fontSize,
        useDark: this.useDark,
        reduceMotion: this.reduceMotion,
        onOpenWorkbenchStep: this.onOpenWorkbenchStep,
        canRegenerate: this.canRegenerate,
        onReply: this.onReply,
        onOpenArtifact: this.onOpenArtifact,
      })
    }
  }
}

@Component
struct UserAttachmentThumbnail {
  @Prop item: UserAttachmentRow = { fileId: '', fileName: '', mediaType: '' };
  @Prop useDark: boolean = false;
  @State pixelMap: image.PixelMap | undefined = undefined;
  @State failed: boolean = false;

  aboutToAppear(): void {
    if (this.item.fileId.length === 0) {
      return;
    }
    void this.loadThumbnail();
  }

  private async loadThumbnail(): Promise<void> {
    try {
      const content = await HarnessAgentHttp.getBinary(`/api/agent/files/${this.item.fileId}/preview`);
      if (content.data.byteLength === 0) {
        this.failed = true;
        return;
      }
      const source = image.createImageSource(content.data);
      this.pixelMap = await source.createPixelMap();
      source.release();
    } catch (_e) {
      this.failed = true;
    }
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.pixelMap !== undefined) {
        Image(this.pixelMap)
          .width(96)
          .height(96)
          .objectFit(ImageFit.Cover)
          .borderRadius(12)
          .clip(true)
      } else {
        Text(this.failed ? 'IMG' : '…')
          .fontSize(11)
          .fontColor(HarnessColors.mutedText(this.useDark))
          .width(96)
          .height(96)
          .textAlign(TextAlign.Center)
          .backgroundColor(HarnessColors.subtleBg(this.useDark))
          .borderRadius(12)
          .clip(true)
      }
    }
    .width(96)
    .height(96)
    .borderRadius(12)
    .clip(true)
  }
}

function isImageAttachment(item: UserAttachmentRow): boolean {
  const lower = item.fileName.toLowerCase();
  return item.mediaType.startsWith('image/') || item.fileKind === 'image' ||
    lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') ||
    lower.endsWith('.webp');
}

function fileExtensionLabel(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0 || dot === fileName.length - 1) {
    return 'FILE';
  }
  return fileName.substring(dot + 1).toUpperCase().substring(0, 4);
}

@Component
struct ArtifactCard {
  @Prop artifact: ArtifactCardRow = { artifactId: '', fileName: '' };
  @Prop useDark: boolean = false;
  onOpen: (artifact: ArtifactCardRow) => void = () => {
  };

  private subtitle(): string {
    const parts: string[] = [];
    if ((this.artifact.fileKind ?? '').length > 0) {
      parts.push(this.artifact.fileKind ?? '');
    }
    if (this.artifact.versionNumber !== undefined) {
      parts.push(`v${this.artifact.versionNumber}`);
    }
    if ((this.artifact.status ?? '').length > 0) {
      parts.push(this.artifact.status ?? '');
    }
    if (this.artifact.isCurrent === true) {
      parts.push('当前版本');
    }
    return parts.join(' · ');
  }

  build() {
    Row({ space: 10 }) {
      Text((this.artifact.fileKind ?? 'FILE').toUpperCase().substring(0, 4))
        .fontSize(10)
        .fontWeight(FontWeight.Bold)
        .fontColor(HarnessColors.linkText(this.useDark))
        .width(34)
        .height(34)
        .textAlign(TextAlign.Center)
        .backgroundColor(HarnessColors.subtleBg(this.useDark))
        .borderRadius(8)
      Column({ space: 2 }) {
        Text(this.artifact.fileName)
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .fontColor(HarnessColors.primaryText(this.useDark))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.subtitle())
          .fontSize(11)
          .fontColor(HarnessColors.mutedText(this.useDark))
          .maxLines(1)
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .backgroundColor(HarnessColors.surface(this.useDark))
    .borderRadius(12)
    .border({ width: 1, color: HarnessColors.composerBorder(this.useDark) })
    .onClick(() => this.onOpen(this.artifact))
  }
}

@Component
struct ReplyResultCard {
  @Prop part: RichPart = { text: '', title: '', detail: '', tool: '', bars: false, points: [] };
  @Prop useDark: boolean = false;
  onTool: (id: string) => void = () => {};
  @State expanded: boolean = false;
  @State selected: number = 0;
  private ctx: CanvasRenderingContext2D = new CanvasRenderingContext2D(new RenderingContextSettings(true));

  aboutToAppear(): void {
    this.selected = Math.max(this.part.points.length - 1, 0);
  }

  private line(x: number, y: number, toX: number, toY: number, color: string, width: number): void {
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width;
    this.ctx.beginPath();
    this.ctx.moveTo(x, y);
    this.ctx.lineTo(toX, toY);
    this.ctx.stroke();
  }

  private draw(): void {
    const points = this.part.points;
    if (!points.length || this.ctx.width < 1) return;
    const width = this.ctx.width;
    const height = this.ctx.height;
    this.ctx.clearRect(0, 0, width, height);
    const dx = width / points.length;
    const bars = this.part.bars;
    const candle = points.some((p) => p.high !== p.low);
    const low = Math.min(bars ? 0 : points[0].low, ...points.map((p) => p.low));
    const high = Math.max(bars ? 0 : points[0].high, ...points.map((p) => p.high));
    const x = (i: number): number => (i + 0.5) * dx;
    const y = (value: number): number => height * (1 - chartFraction(value, low, high));
    const base = bars ? y(0) : height;
    this.line(0, base, width, base, '#50808080', 1);
    points.forEach((point, i) => {
      if (bars || candle) {
        const color = point.value >= (bars ? 0 : point.open) ? '#DB554E' : '#159777';
        if (candle) this.line(x(i), y(point.low), x(i), y(point.high), color, 1);
        const from = bars ? base : y(point.open);
        const end = y(point.value);
        this.line(x(i), from, x(i), end === from ? from + 1 : end, color, Math.min(22, Math.max(1, dx * 0.66)));
      } else if (i > 0) {
        this.line(x(i - 1), y(points[i - 1].value), x(i), y(point.value), '#4285D4', 2);
      }
    });
    this.line(x(this.selected), 0, x(this.selected), height, '#80808080', 1);
    this.ctx.fillStyle = '#4285D4';
    this.ctx.beginPath();
    this.ctx.arc(x(this.selected), y(points[this.selected].value), 4, 0, Math.PI * 2);
    this.ctx.fill();
  }

  private summary(): string {
    const p = this.part.points[this.selected];
    if (!p) return '';
    return p.high === p.low ? `${p.label}   ${p.value}` :
      `${p.label}   开 ${p.open}  高 ${p.high}  低 ${p.low}  收 ${p.value}`;
  }

  build() {
    Column({ space: 9 }) {
      Text(this.part.title).fontSize(15).fontWeight(FontWeight.Medium).fontColor(HarnessColors.primaryText(this.useDark))
      if (this.part.text.length > 0) {
        Text(this.part.text).fontSize(14).fontColor(HarnessColors.secondaryText(this.useDark))
      }
      if (this.part.points.length > 0) {
        Text(this.summary()).fontSize(13).fontColor(HarnessColors.linkText(this.useDark))
        Canvas(this.ctx).width('100%').height(130).onReady(() => this.draw())
        if (this.part.points.length > 1) {
          Slider({ value: this.selected, min: 0, max: this.part.points.length - 1, step: 1 })
            .accessibilityText(this.part.title)
            .onChange((value: number) => {
              this.selected = Math.round(value);
              this.draw();
            })
          Row() {
            Text(this.part.points[0].label).fontSize(12).fontColor(HarnessColors.mutedText(this.useDark))
            Blank()
            Text(this.part.points[this.part.points.length - 1].label).fontSize(12).fontColor(HarnessColors.mutedText(this.useDark))
          }.width('100%')
        }
      }
      Row({ space: 18 }) {
        Text(this.expanded ? '收起明细' : '查看明细').fontSize(14).fontColor(HarnessColors.linkText(this.useDark))
          .onClick(() => { this.expanded = !this.expanded; })
        if (this.part.tool.length > 0) {
          Text('查看来源').fontSize(14).fontColor(HarnessColors.linkText(this.useDark))
            .onClick(() => this.onTool(this.part.tool))
        }
      }
      if (this.expanded) {
        Text(this.part.points.length ? this.part.points.map((p) => `${p.label}  ${p.value}  ${p.detail}`).join('\n') :
          this.part.detail).fontSize(13).fontColor(HarnessColors.secondaryText(this.useDark)).copyOption(CopyOptions.LocalDevice)
      }
    }
    .alignItems(HorizontalAlign.Start)
    .padding(14)
    .width('100%')
    .border({ width: 1, color: '#40808080', radius: 14 })
  }
}
