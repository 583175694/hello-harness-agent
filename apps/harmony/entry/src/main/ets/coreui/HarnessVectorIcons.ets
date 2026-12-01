/** Gate A：圆角几何占位矢量，对齐 Android Material Rounded / iOS SF 线框感。 */

/** 顶栏会话列表：圆角横线 + 右上状态点。 */
@Component
export struct HarnessSessionDrawerIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 22;
  @Prop stroke: number = 2.5;
  @Prop gap: number = 5;
  private readonly accentDot: string = '#00C4B3';

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Column({ space: this.gap }) {
        Row()
          .width(this.size * 0.78)
          .height(this.stroke)
          .borderRadius(this.stroke / 2)
          .backgroundColor(this.color)
        Row()
          .width(this.size * 0.78)
          .height(this.stroke)
          .borderRadius(this.stroke / 2)
          .backgroundColor(this.color)
        Row()
          .width(this.size * 0.78)
          .height(this.stroke)
          .borderRadius(this.stroke / 2)
          .backgroundColor(this.color)
      }
      .width(this.size)
      .height(this.size)
      .justifyContent(FlexAlign.Center)
      Column()
        .width(this.size * 0.22)
        .height(this.size * 0.22)
        .borderRadius(this.size * 0.11)
        .backgroundColor(this.accentDot)
        .margin({ top: -1, right: -1 })
    }
    .width(this.size)
    .height(this.size)
  }
}

/** 线框气泡 + 中心加号：顶栏新建会话。 */
@Component
export struct HarnessNewChatIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 22;
  @Prop stroke: number = 2;

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column()
        .width(this.size * 0.88)
        .height(this.size * 0.88)
        .borderRadius(this.size * 0.44)
        .border({ width: this.stroke, color: this.color })
      Row()
        .width(this.size * 0.36)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
      Row()
        .width(this.stroke)
        .height(this.size * 0.36)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
    }
    .width(this.size)
    .height(this.size)
  }
}

/** 顶栏更多 / 工作台入口：竖向三点。 */
@Component
export struct HarnessMoreVerticalIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 20;
  @Prop dot: number = 2.5;
  @Prop gap: number = 3;

  build() {
    Column({ space: this.gap }) {
      Column().width(this.dot).height(this.dot).borderRadius(this.dot / 2).backgroundColor(this.color)
      Column().width(this.dot).height(this.dot).borderRadius(this.dot / 2).backgroundColor(this.color)
      Column().width(this.dot).height(this.dot).borderRadius(this.dot / 2).backgroundColor(this.color)
    }
    .width(this.size)
    .height(this.size)
    .justifyContent(FlexAlign.Center)
  }
}

/** Lucide align-left：顶栏打开会话列表。 */
@Component
export struct HarnessAlignLeftIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 22;
  @Prop stroke: number = 2.5;
  @Prop gap: number = 4.5;

  build() {
    Column({ space: this.gap }) {
      Row()
        .width(this.size * 0.73)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
      Row()
        .width(this.size * 0.36)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
      Row()
        .width(this.size * 0.55)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
    }
    .width(this.size)
    .height(this.size)
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Start)
  }
}

@Component
export struct HarnessMenuIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop barWidth: number = 18;
  @Prop barHeight: number = 2.5;
  @Prop gap: number = 4;

  build() {
    Column({ space: this.gap }) {
      Row()
        .width(this.barWidth)
        .height(this.barHeight)
        .borderRadius(this.barHeight / 2)
        .backgroundColor(this.color)
      Row()
        .width(this.barWidth)
        .height(this.barHeight)
        .borderRadius(this.barHeight / 2)
        .backgroundColor(this.color)
      Row()
        .width(this.barWidth)
        .height(this.barHeight)
        .borderRadius(this.barHeight / 2)
        .backgroundColor(this.color)
    }
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Center)
  }
}

/** 工作台：圆角方框 + 斜向笔。 */
@Component
export struct HarnessWorkbenchIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 20;
  @Prop stroke: number = 2;
  @Prop corner: number = 4;

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column()
        .width(this.size)
        .height(this.size)
        .borderRadius(this.corner)
        .border({ width: this.stroke, color: this.color })
      Row()
        .width(this.size * 0.28)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: 45 })
        .position({ x: this.size * 0.58, y: this.size * 0.32 })
      Row()
        .width(this.size * 0.32)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: 45 })
        .position({ x: this.size * 0.38, y: this.size * 0.52 })
    }
    .width(this.size)
    .height(this.size)
  }
}

@Component
export struct HarnessPlusIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 20;
  @Prop stroke: number = 2.5;

  build() {
    Stack() {
      Row()
        .width(this.size * 0.55)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
      Row()
        .width(this.stroke)
        .height(this.size * 0.55)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
    }
    .width(this.size)
    .height(this.size)
  }
}

@Component
export struct HarnessChevronDownIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 12;
  @Prop stroke: number = 2;

  build() {
    Stack() {
      Row()
        .width(this.size * 0.55)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: 45 })
        .position({ x: this.size * 0.08, y: this.size * 0.38 })
      Row()
        .width(this.size * 0.55)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: -45 })
        .position({ x: this.size * 0.38, y: this.size * 0.38 })
    }
    .width(this.size)
    .height(this.size * 0.65)
  }
}

@Component
export struct HarnessArrowUpIcon {
  @Prop color: ResourceColor = Color.White;
  @Prop size: number = 16;
  @Prop stroke: number = 2.5;

  build() {
    Stack() {
      Row()
        .width(this.size * 0.5)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: -45 })
        .position({ x: this.size * 0.12, y: this.size * 0.42 })
      Row()
        .width(this.size * 0.5)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: 45 })
        .position({ x: this.size * 0.38, y: this.size * 0.42 })
      Row()
        .width(this.stroke)
        .height(this.size * 0.42)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .position({ x: (this.size - this.stroke) / 2, y: this.size * 0.42 })
    }
    .width(this.size)
    .height(this.size)
  }
}

@Component
export struct HarnessCloseIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 14;
  @Prop stroke: number = 2;

  build() {
    Stack() {
      Row()
        .width(this.size * 0.65)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: 45 })
      Row()
        .width(this.size * 0.65)
        .height(this.stroke)
        .borderRadius(this.stroke / 2)
        .backgroundColor(this.color)
        .rotate({ angle: -45 })
    }
    .width(this.size)
    .height(this.size)
  }
}

/** 圆角重叠双矩形：助手回复复制图标。 */
@Component
export struct HarnessRoundedCopyIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 17;
  @Prop stroke: number = 1.6;

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Column()
        .width(this.size * 0.64)
        .height(this.size * 0.64)
        .borderRadius(this.size * 0.18)
        .border({ width: this.stroke, color: this.color })
      Column()
        .width(this.size * 0.64)
        .height(this.size * 0.64)
        .borderRadius(this.size * 0.18)
        .backgroundColor(Color.Transparent)
        .border({ width: this.stroke, color: this.color })
        .position({ x: 0, y: this.size * 0.24 })
    }
    .width(this.size)
    .height(this.size)
  }
}

/** 圆角线框点赞图标。 */
@Component
export struct HarnessThumbUpIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 17;
  @Prop stroke: number = 1.6;

  build() {
    Path()
      .width(this.size)
      .height(this.size)
      .commands('M7 10V20M7 10L11 4C11.8 2.8 13.5 3.3 13.5 4.7V8.5H18.2C19.6 8.5 20.6 9.8 20.3 11.1L19.1 17.6C18.8 19 17.6 20 16.2 20H5.5C4.1 20 3 18.9 3 17.5V12.5C3 11.1 4.1 10 5.5 10H7Z')
      .fill(Color.Transparent)
      .stroke(this.color)
      .strokeWidth(this.stroke)
      .strokeLineCap(LineCapStyle.Round)
      .strokeLineJoin(LineJoinStyle.Round)
  }
}

/** 圆角线框点踩图标。 */
@Component
export struct HarnessThumbDownIcon {
  @Prop color: ResourceColor = Color.Black;
  @Prop size: number = 17;
  @Prop stroke: number = 1.6;

  build() {
    Path()
      .width(this.size)
      .height(this.size)
      .commands('M7 14V4M7 14L11 20C11.8 21.2 13.5 20.7 13.5 19.3V15.5H18.2C19.6 15.5 20.6 14.2 20.3 12.9L19.1 6.4C18.8 5 17.6 4 16.2 4H5.5C4.1 4 3 5.1 3 6.5V11.5C3 12.9 4.1 14 5.5 14H7Z')
      .fill(Color.Transparent)
      .stroke(this.color)
      .strokeWidth(this.stroke)
      .strokeLineCap(LineCapStyle.Round)
      .strokeLineJoin(LineJoinStyle.Round)
  }
}
