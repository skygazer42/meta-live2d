## 右下角项目助手

启动后端与 Next.js 后，打开 [本地双项目演示](http://127.0.0.1:3000/widget-demo.html)。使用源码 Compose 时，演示页由后台端口提供。两个示例项目分别使用自写 WebGL 和 Live2D。

把下列脚本加到项目页，把两个地址分别换成网站的助手域名和脚本地址。每个项目页使用自己的 `appId`。SPA 路由提交后调用 `window.SentioWidget.setContext({ appId, pageId })`。同一个 `appId` 保留对话，换项目时使用目标项目的会话。

```html
<script>
  window.sentioConfig = {
    baseUrl: 'https://assistant.example.com',
    displayMode: 'avatar',
    appId: 'meta-live2d',
    pageId: 'deployment',
  };
</script>
<script src="https://assistant.example.com/embed.js" defer></script>
```

在 `configs/apps/sentio_apps.json` 为每个应用配置角色、`ext.avatar_implementation` 和 `widget`。将网站的完整 origin 加进 `allowed_origins`，将可用的页面 ID 加进 `page_ids`。`knowledge_files` 填 `configs/` 下的资料，`actions` 登记对话中可以打开的文档。

示例默认启用资料演示和 Edge TTS。使用 OpenAI Compatible 时，为后端配置 `SENTIO_WIDGET_OPENAI_BASE_URL`、`SENTIO_WIDGET_OPENAI_API_KEY` 和 `SENTIO_WIDGET_OPENAI_MODEL`。使用示例的 Dify ASR 时，为后端配置 `SENTIO_WIDGET_ASR_API_SERVER`、`SENTIO_WIDGET_ASR_API_KEY` 和 `SENTIO_WIDGET_ASR_USERNAME`。源码 Compose 从启动环境将这些变量传给 `adh-api`。用户在面板内发起录音时，浏览器申请麦克风权限。

源码 Compose 默认在本机提供后台端口 8880 和挂件端口 8081。部署时将 HTTPS 反代接到挂件端口，后台端口供管理使用。源码前后端分开运行时，令 `SENTIO_WIDGET_BACKEND_URL` 指向 Next.js 能访问的 FastAPI 地址，默认为 `http://127.0.0.1:8880`。HTTPS 宿主页若配置了 `Permissions-Policy`，需允许助手域录音。服务端对话存在单进程内存中，重启或会话过期后会建立新会话，浏览器已显示的历史仍可查看。

## 嵌入个人网站
### iframe方式
1. 将[iframe.html](./iframe.html)中的`iframe`部分替换为[skygazer42](https://github.com/skygazer42)分享应用中`iframe`的代码。
2. 使用浏览器打开[iframe.html](./iframe.html)即可。
### script方式
1. 将[script.html](./script.html)中的`script`部分替换为[skygazer42](https://github.com/skygazer42)分享应用中`script`的代码。
2. 使用浏览器打开[script.html](./script.html)即可。
