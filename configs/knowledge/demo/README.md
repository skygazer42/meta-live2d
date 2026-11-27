### 接入 Sentio 挂件

1. 部署 Sentio 服务，并将嵌入网站的来源加入应用登记的 allowed_origins。
2. 在项目页设置 window.sentioConfig，填写 Sentio 的地址、appId: "demo" 和 displayMode: "avatar"。
3. 加载部署地址的 embed.js。刷新页面后可以在右下角打开挂件。
4. 部署语音交互时，宿主与 Sentio 页面均使用 HTTPS。
