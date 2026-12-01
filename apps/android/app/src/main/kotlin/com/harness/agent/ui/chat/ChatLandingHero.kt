package com.harness.agent.ui.chat

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.harness.agent.R
import com.harness.agent.coreui.primitives.AppText
import com.harness.agent.coreui.primitives.AppTextStyle
import com.harness.agent.coreui.tokens.LocalHarnessColors

@Composable
fun ChatLandingHero(
    welcomeText: String,
    modifier: Modifier = Modifier,
    showDemoEntry: Boolean = false,
    onOpenDemo: () -> Unit = {},
) {
    val colors = LocalHarnessColors.current
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Image(
            painter = painterResource(id = R.drawable.brand_icon_app),
            contentDescription = null,
            modifier = Modifier.size(76.dp),
            contentScale = ContentScale.Fit,
        )
        androidx.compose.material3.Text(
            text = welcomeText,
            color = colors.primary,
            fontSize = 17.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(top = 14.dp),
        )
        androidx.compose.material3.Text(
            text = "输入你的目标，或上传图片与文件开始",
            color = colors.muted,
            fontSize = 13.sp,
            modifier = Modifier.padding(top = 6.dp),
        )
        if (showDemoEntry) {
            AppText(
                text = "加载演示 Mock（对话 + 工作台）",
                style = AppTextStyle.Link,
                modifier =
                    Modifier
                        .padding(top = 16.dp)
                        .clickable(onClick = onOpenDemo)
                        .testTag("landing-load-demo-mock"),
            )
            AppText(
                text = "或：设置 → 演示场景",
                style = AppTextStyle.Muted,
                modifier = Modifier.padding(top = 6.dp),
            )
        }
    }
}
