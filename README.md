# 前后端对接与部署上线动画

一个纯前端网页动画，用图形和动效展示软件开发中前端与后端如何对接，以及应用如何构建、部署并上线。动画没有配音，每个场景的文字讲解显示在画面右侧的讲解面板中。

- 网页：`index.html`（单文件，内联 CSS/JS，不依赖任何网络资源）
- 视频：`output/frontend-backend-deploy.webm`（1920x1080，30 fps，时长 2 分 16 秒，VP8 编码）

## 场景列表

| 序号 | 阶段 | 场景 | 时长 |
| --- | --- | --- | --- |
| 1 | 总览 | 一个 Web 应用由什么组成？（前端 + 后端 + 数据库） | 9 秒 |
| 2 | 前后端对接 | 需求评审与接口约定（API 文档、JSON 结构） | 12 秒 |
| 3 | 前后端对接 | 并行开发：前端 Mock，后端写接口 | 12 秒 |
| 4 | 前后端对接 | 一次请求的旅程（HTTP 请求 → 路由 → 业务逻辑 → 数据库 → JSON 响应 → 渲染） | 16 秒 |
| 5 | 前后端对接 | 前后端联调：跨域（CORS）与错误处理（200/400/401/500） | 13 秒 |
| 6 | 部署上线 | Git 提交与代码评审（commit、push、Pull Request） | 11 秒 |
| 7 | 部署上线 | CI 持续集成：自动安装依赖、测试、构建打包 | 13 秒 |
| 8 | 部署上线 | 部署：镜像推送、服务器拉取启动容器、静态资源上传 CDN | 12 秒 |
| 9 | 部署上线 | 上线访问：域名、DNS、HTTPS 与 Nginx 反向代理 | 14 秒 |
| 10 | 部署上线 | 上线之后：监控告警与回滚 | 12 秒 |
| 11 | 总览 | 全流程回顾 | 12 秒 |

## 打开网页

双击 `index.html`，或用浏览器（Chrome / Edge / Firefox / Safari）打开它。页面会自动播放，并按窗口大小等比缩放。

操作方式：

- 底部按钮：播放/暂停、重播、上一步、下一步
- 点击进度条可跳转到任意时间点
- 点击顶部的场景标签可直接跳到该场景
- 键盘：空格键播放/暂停，左右方向键切换上一个/下一个场景

在地址后加 `?capture=1`（例如 `index.html?capture=1`）会隐藏控制栏并停止自动播放，这是录制视频时使用的模式。

## 重新生成视频

需要 Node.js 和 Playwright 自带的 Chromium 与 ffmpeg（脚本里写的是本环境中的绝对路径，换机器时请修改 `render/render.js` 顶部的 `PW_CORE`、`CHROME`、`FFMPEG` 常量）。

```bash
source ~/.nvm/nvm.sh && node render/render.js
```

脚本会逐帧调用页面的 `window.__seek(t)` 并截图，把 JPEG 帧通过管道送进 ffmpeg 编码，所以输出的每一帧都是精确的，与机器速度无关。在本环境中完整渲染约需 3.5 分钟。

可选参数：

| 参数 | 说明 |
| --- | --- |
| `--fps <n>` | 帧率，默认 30 |
| `--out <路径>` | 输出文件，默认 `output/frontend-backend-deploy.webm` |
| `--start <秒>` / `--end <秒>` | 只渲染一段（用于快速测试） |
| `--require-font` | 检测不到中文字体时直接退出（退出码 2），不渲染 |

另有 `node render/verify-page.js`，用于检查页面能否正常加载、每个场景能否跳转，并把截图保存到 `output/frames-check/`。

## 中文字体说明（重要）

网页在普通电脑上会使用系统自带的中文字体（苹方、微软雅黑、Noto Sans CJK 等），显示正常。

但生成视频时使用的是无头浏览器，如果所在机器没有安装中文字体，视频里的中文会显示为空白。当前这份视频就是在没有中文字体的环境中渲染的，所以视频中的中文讲解文字是空白的，英文、数字、代码和动画本身正常。

解决方法：把任意中文字体文件（例如 Noto Sans SC 或思源黑体）放到 `fonts/cjk.otf`（也支持 `fonts/cjk.ttf`、`fonts/cjk.woff2`），然后重新渲染：

```bash
source ~/.nvm/nvm.sh && node render/render.js --require-font
```

页面会通过 `@font-face`（字体名 `CJKLocal`）优先加载这个文件。渲染脚本开始前会检测中文是否能正常绘制，检测不到时会打印 WARNING。

## 视频格式说明

输出格式是 WebM（VP8 编码）。原因是当前环境里唯一可用的 ffmpeg 是 Playwright 自带的精简版，它只支持 VP8 编码，无法输出 MP4/H.264。主流浏览器和 VLC 等播放器都能直接播放 WebM。

如需 MP4，可以在装有完整 ffmpeg 的电脑上转换：

```bash
ffmpeg -i frontend-backend-deploy.webm -c:v libx264 -pix_fmt yuv420p frontend-backend-deploy.mp4
```
