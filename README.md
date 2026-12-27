# Sunward 水印相机

面向 Android 和 iOS 的拍摄应用原型。使用 React Native、Expo SDK 58、TypeScript 和 SQLite。无需注册账号，水印和拍摄记录保存在手机上。

## 如何使用

1. 点 **水印**，选择三个模板中的一个，填写标题和备注，点 **保存并使用**。备注可以填地点或工作内容。
2. 在 **照片** 模式按下快门，或在 **视频** 模式开始录制，再按一次结束。录制最长 60 秒，合成期间请保持应用在前台。
3. 点 **相册** 查看作品。打开照片或视频可调用系统分享菜单。

水印包含按快门时的设备本地时间。视频使用开始录制的时间，整段保持不变。照片由应用合成画面导出为 JPEG，分辨率取决于合成视图。视频使用原生模块输出 MP4。当前版本没有定位验证、云同步或防篡改功能。

## 本地开发

建议使用 Node.js 22.24 或 Node.js 24 和 npm。

```sh
git clone https://github.com/jaysunward-lang/Sunward-Watermark-Camera.git
cd Sunward-Watermark-Camera
npm ci
npm run typecheck
npm test
```

### 只试数据库

在项目目录执行以下命令，无需手机或额外的数据库服务。

```sh
npm run db:demo
```

命令创建独立的 `sunward-demo.sqlite`，每次运行增加一条照片和一条视频的模拟记录，并列出最新的六条。示例只写元数据，不生成图片或视频。桌面示例用 Node 内置的 SQLite，和手机端共享 [database.ts](./database.ts) 的建表、升级和查询代码。

### 在手机上运行

| 场景 | 命令 | 环境 |
| --- | --- | --- |
| 预览照片、水印设置和数据库 | `npx expo start --go` | 手机使用兼容 SDK 58 的 Expo Go 扫码 |
| Android 原生版 | `npm run android -- --device` | Android Studio、Android SDK、JDK、已连接的 Android 13 或更高版本真机 |
| iOS 原生版 | `npm run ios -- --device` | macOS、Xcode、开发签名和已连接的 iPhone |

录制视频需要包含 [视频水印原生组件](https://github.com/ste00martin/expo-video-watermark) 的原生版。Expo Go 中会提示安装原生版。第一次运行原生构建命令会生成对应的原生工程。相机功能请在真机上验证。

## 数据库与隐私

手机首次启动时自动创建 `sunward.sqlite`。数据库开启外键和 WAL，使用 `PRAGMA user_version` 记录结构版本。当前版本为 1。

| 表 | 用途 |
| --- | --- |
| `templates` | 保存三个可编辑模板的标题和备注 |
| `settings` | 保存当前模板的外键，重启后恢复选择 |
| `captures` | 保存相对文件名、媒体类型、模板编号、当时的水印文字和拍摄时间，以时间和编号倒序分页 |

合成的照片与视频放在应用文档目录的 `captures/` 中。更改模板不会改写历史记录。应用不会自动上传作品或写入系统相册。要保留重要作品，请先从应用内分享导出。卸载应用或清除数据可能导致本机记录与作品丢失。

仓库仅提供源码、配置和测试。数据库文件、媒体、签名和本地环境配置均由 [忽略规则](./.gitignore) 排除。数据库使用普通 SQLite，未另加应用层加密。

## 验证

- `npm test` 在独立的临时 SQLite 文件上检查建库和重启、参数绑定、排序分页、约束、事务回滚、版本保护和时间格式。
- `npx expo export --platform android --platform ios` 验证两个平台的 JavaScript 打包。导出的资源包不能直接安装到手机。
- 真机验收时，分别拍摄一张照片和一段有声视频，检查导出的文件是否带水印。关闭再打开应用，修改模板，确认原作品的水印和历史记录保持不变。
