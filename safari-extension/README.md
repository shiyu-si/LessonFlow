# 课序 · LessonFlow 独立 Safari Web Extension 与 macOS 宿主工程

本目录交付与单文件 `LessonFlow.user.js` 复用同一份核心逻辑的独立 Safari Web Extension（Manifest V3）与 macOS 原生宿主工程，面向 **macOS 站外分发**（暂不做 iOS、App Store 上架或公开发布），让另一台 Mac 的用户无需安装 Userscripts 即可安装宿主 App、在 Safari 启用扩展并配置自己的密钥。

---

## 一、四阶段就绪状态（严格区分模拟校验与实机验证）

| 阶段 | 状态 | 说明与证据 |
| --- | --- | --- |
| **阶段 1 · 资源校验** | **已通过（本地模拟）** | `npm run build:extension`（含 `swiftc -swift-version 5` 双目标零警告类型检查、`project.yml` 不覆盖模板校验、`host_permissions` 防扩张校验与 `pan-yz.chaoxing.com/screen/*` 权限校验）、`npm run test:extension`（12 项桥接/双受限通道/多模态图像透传与 Base64 脱敏/原生查看脱敏/`doc-frame-bridge` 单测 + 8 项 WebKit 端到端测试 + 5 项隔离模拟工具链脚本与 `.appex` 包完整性测试）与 18/18 `KeychainStoreTests`（含 13 项模拟 LocalAuthentication、R1/R4/R5/R6、A→B→A 轮换与双实例并发消费测试）全部通过。 |
| **阶段 2 · 编译通过** | **待完整 Xcode 机执行** | 本机仅安装 Command Line Tools（`xcodebuild`、`xcrun safari-web-extension-packager`、`xcodegen` 均缺失，详见 `npm run check:toolchain`）。已交付双目标 `project.yml`、`Info.plist.template`、`Extension-Info.plist.template`、双份 `.entitlements`、`LessonFlow.xcconfig.template` 及可复现脚本 `scripts/generate-xcode-project.sh`、`scripts/package-macos.sh`。 |
| **阶段 3 · 实机加载** | **待真机 Safari 验证** | 需在完整 Xcode 机完成 Debug 构建后，于真实 Safari 核验宿主启动、`.appex` 启用、网站授权、真机系统钥匙串读写与学习通实页（含 4.2 双 PDF + 插图页面）。 |
| **阶段 4 · 可对外分发** | **待签名证书与公证授权** | 需使用用户本人的 `Developer ID Application` 证书完成 inside-out 签名、Hardened Runtime、时间戳、`notarytool` 公证、`stapler` 装订、`spctl` 检查及第二台全新 Mac 实测。 |

> **声明**：本阶段所有自动化测试（含 `test-scripts.mjs` 使用的隔离模拟工具链 `xcodebuild`/`xcodegen`/`xcrun`/`codesign`/`hdiutil`/`spctl`）均运行在本地 Node / Playwright WebKit / Swift 内存模拟环境中，用于验证脚本参数解析、产物依赖、entitlements 变量展开、签名顺序与装订后重打包逻辑；**不等同于**真实 Xcode 编译、真实 Developer ID 签名、Apple 公证服务或真实 Safari 实机验收。

---

## 二、统一标识、双目标分离与钥匙串隔离

所有标识符以 [config.json](./config.json) 为唯一配置源，并由 `build-extension.mjs` 交叉校验：

| 配置项 | 值 / 模板 | 用途 |
| --- | --- | --- |
| **Host App Bundle ID** | `local.lessonflow.macos.host` | macOS 宿主应用与 `background.js` 调用 `sendNativeMessage` 的 `NATIVE_APP_ID` |
| **Extension Bundle ID** | `local.lessonflow.macos.host.Extension` | 嵌入宿主的 Safari Web Extension（`.appex`），宿主通过 `Info.plist` 的 `LFExtensionBundleIdentifier` 查询其启用状态并打开 Safari 扩展设置 |
| **扩展点与主类** | `com.apple.Safari.web-extension` / `$(PRODUCT_MODULE_NAME).SafariWebExtensionHandler` | 定义于 `macos-host/Extension-Info.plist.template` |
| **最低系统版本 / 版本号 / Swift** | macOS `13.0` / `1.0.9`（Build `10`） / `SWIFT_VERSION = 5` | 同步于 `config.json`、`manifest.json`、`popup.html`、`project.yml`、`LessonFlow.xcconfig.template`，且已通过 `swiftc -swift-version 5 -typecheck` 校验 |
| **Keychain Service** | `local.lessonflow.deepseek` | 写入两端 `Info.plist` 的 `LFKeychainService` |
| **共享钥匙串访问组** | `$(AppIdentifierPrefix)local.lessonflow.macos.shared` | 双份 `.entitlements`（`LessonFlowHost.entitlements` / `LessonFlowExtension.entitlements`）与两端 `Info.plist` 声明一致，确保签名后宿主与扩展访问同一共享钥匙串组 |
| **Data Protection Keychain** | `kSecUseDataProtectionKeychain: true` + `kSecAttrAccessGroup` | macOS 上仅在同时开启 Data Protection Keychain 时 `kSecAttrAccessGroup` 生效；`KeychainStore.swift` 优先 `SecItemUpdate`，更新失败绝不删除旧值 |
| **Safari 多配置隔离** | `SFExtensionProfileKey`（macOS 14+ `UUID`） | `SafariWebExtensionHandler.swift` 提取配置 UUID，由 `KeychainStore` 按 `profile:<uuid>::<account>` 隔离不同 Safari 配置（默认配置为 `nil`）；宿主清除按钮执行全配置 `clearAll(allProfiles: true)`，单配置扩展弹窗仅清除当前配置 |
| **双目标源码边界** | `LessonFlowApp.swift` 与 `KeyRevealController.swift` 仅宿主、`SafariWebExtensionHandler.swift` 仅扩展、`KeychainStore.swift` 双目标共享、`KeychainStoreTests.swift` 严格排除于发行包外 | 定义于 `macos-host/project.yml` 并由 `build-extension.mjs` 与 `package-macos.sh` 双重校验 |
| **双受限 DeepSeek 网络通道** | 仅放行 `POST https://api.deepseek.com/chat/completions`（支持纯文字与 `deepseek-flash` 多模态内联 Base64 `image_url`）与 `GET https://api.deepseek.com/user/balance`（无请求体、`redirect: "error"`），错误日志自动剥离 Base64 图像数据与密钥 | 定义于 `config.json` 与 `resources/background.js`，拒绝其他任意方法、域名、路径、查询参数或 3xx 跳转，不新增任何域名或跨域图片代理权限 |
| **macOS 原生完整密钥查看（1C）** | 扩展发起 60 秒单次非密文票据（按独立账户 `reveal-ticket:<requestId>` 存储并附带跨进程单调序号，绑定非空用户槽、Safari 配置、完整 SHA-256 摘要与原生写实例版本 `v1:<full-sha256>:<uuid>`），宿主点击严格绑定界面已确认请求，经 `LAContext.evaluatePolicy(.deviceOwnerAuthentication)` 每次重新认证、消费指定票据后再次复核当前密钥实例与有效期，仅在原生窗口展示 10 秒 | `KeychainStore.swift` + `KeyRevealController.swift` + `LessonFlowApp.swift`；认证期间及展示期间发生失焦/切后台/锁屏/关窗/换钥立即作废并隐藏，消费仅作用于目标请求账户且复核序号，冲突时保留新请求并拒绝已失效请求 |

### 图标资源
- 扩展图标：`resources/images/icon-{16,32,48,64,96,128,256,512}.png`（已在 `resources/manifest.json` 的 `icons` 与 `action.default_icon` 中引用）。
- macOS 应用图标：`macos-host/Assets.xcassets/AppIcon.appiconset/`（含 `Contents.json` 与 16×16 至 512×512@2x 全套尺寸）。
- 图标生成脚本：`node safari-extension/scripts/generate-icons.mjs`（零外部依赖，可复现重新生成）。

---

## 三、从 Userscripts 迁移到独立 Safari 扩展指南

> **严禁静默复制数据**：出于安全与权限边界，独立 Safari 扩展**不会且禁止**静默读取或迁移 Userscripts 扩展存储中的任何密钥、课程授权或偏好设置。

### 1. 迁移前：先停用旧 Userscripts 脚本（防止双重运行）
1. 在学习通章节页点击当前课序面板的「停止」。
2. 打开 Safari「设置 → 扩展 → Userscripts」，或点击工具栏 Userscripts 图标，将旧版 `课序 · LessonFlow` 脚本**停用**（或移出脚本目录）。
3. **双重运行防线说明**：即使短暂忘记停用，核心脚本已具备同步 `#lessonflow-host` 独占守卫（WebKit 端到端测试已验证 Userscripts 先加载与独立扩展先加载两种顺序下均仅挂载 1 个面板、仅发 1 份请求、仅提交 1 次）；但仍强烈建议停用旧脚本，避免浏览器同时维持两份内容脚本注入并混淆存储来源。

### 2. 需要手动重新配置的项目清单

| 配置项 | 原 Userscripts 位置 | 独立扩展位置 | 是否自动迁移 | 迁移操作 |
| --- | --- | --- | --- | --- |
| DeepSeek API 密钥 | Userscripts 扩展存储 | macOS 系统钥匙串（`local.lessonflow.deepseek`） | **否（禁止静默复制）** | 在独立扩展中手动输入或导入本机密钥文件并按需勾选保存 |
| 「记住本课程」自动提交授权 | Userscripts 扩展存储 | macOS 系统钥匙串（按站点/用户/Safari 配置隔离） | **否（禁止静默复制）** | 首次进入课程核对无误后重新勾选「记住本课程」 |
| 常规偏好（自动切页、自动切页签、后台续播、文档阅读档位、深浅色、通知） | Userscripts 扩展存储 | 独立扩展 `browser.storage.local` | **否** | 打开控制面板「设置」按个人习惯重新调整 |
| 按课程倍速偏好 | Userscripts 扩展存储 | 独立扩展 `browser.storage.local` | **否** | 进入对应课程后按需重新开启并选择目标倍速 |
| 历史运行进度（`sessionStorage`） | 当前标签页临时存储 | 刷新后独立重建 | **否** | 停用旧脚本并刷新课程页后再点击「开始」 |

### 3. 安装、网站授权、停用、卸载与回退

#### 安装与网站授权
1. 将打包完成（并已签名/公证）的 `LessonFlow.app` 拖入 `/Applications`（应用程序）目录并双击打开一次。
2. 在宿主窗口点击「打开 Safari 扩展设置」，勾选启用「课序 · LessonFlow」。
3. 打开学习通章节页（例如 `https://mooc1.chaoxing.com/mycourse/studentstudy...`），在 Safari「设置 → 网站 → 课序 · LessonFlow」中**仅为授权课程主域名（如 `mooc1.chaoxing.com`）及内嵌文档子域（`pan-yz.chaoxing.com`，仅限 `/screen/*` 路径用于跨子域内嵌图片式 PDF 阅读器桥接）设为允许**，其余网站保持「询问」或「拒绝」。
   - 说明：`manifest.json` 严格限定仅在 `https://*.chaoxing.com/{mycourse,mooc2-ans/mycourse}/studentstudy*`（`all_frames: false`）注入核心脚本，并仅在 `https://pan-yz.chaoxing.com/screen/*`（`all_frames: true`）注入无 UI、无凭据权限的轻量阅读器子帧桥接脚本 `doc-frame-bridge.js`（严格绑定 `window.top` + `*.chaoxing.com` origin + 单会话随机 token + TTL 过期与 `pagehide`/`release` 清理）。
   - **与单文件 Userscripts 版的能力边界**：单文件 `LessonFlow.user.js` 使用 `@noframes`，**不具备**跨子域 `pan-yz.chaoxing.com/screen/*` 子帧注入能力——在相同跨子域 5.4 夹具中，独立扩展可通过 `doc-frame-bridge.js` 桥接完成阅读，而单独运行 Userscripts 在同源策略阻断 `pan-yz` 子帧时仍会提示「框架不可访问或尚未加载」（请勿将独立扩展的子帧桥接能力视为单文件版已具备的能力）。
4. 刷新课程页，确认右侧出现折叠的课序面板；首次使用建议保持「手动作答」模式并先点击「页面诊断」。

#### 停用与卸载
1. **清除数据**：点击 Safari 工具栏课序扩展图标，在弹窗中点击「清除本用户全部设置与钥匙串密钥」。若系统钥匙串权限受限导致**部分失败**（本地偏好已清但钥匙串未清），弹窗会明确提示部分失败原因并显示「重试清除钥匙串」按钮；也可在 `LessonFlow.app` 宿主窗口点击「清除本机钥匙串密钥（全部配置）」。
2. **停用扩展**：在 Safari「设置 → 扩展」中取消勾选「课序 · LessonFlow」。
3. **卸载应用**：退出 `LessonFlow.app`，将其从 `/Applications` 移入废纸篓，重启 Safari 并确认扩展列表及钥匙串（`local.lessonflow.deepseek`）无残留。

#### 回退到 Userscripts 版
1. 按上述步骤停用并退出独立扩展 `LessonFlow.app`。
2. 重新启用 Userscripts 扩展中的 `LessonFlow.user.js`（或 `dist/LessonFlow-v1.0.9.user.js`）。
3. 刷新学习通课程页，原 Userscripts 扩展存储中的偏好与设置即可继续使用（如先前未在 Userscripts 中主动删除）。

---

## 四、在具备完整 Xcode 的 Mac 上执行的确切命令

本机仅含 Command Line Tools，下列命令可在任意安装了 **Xcode 15+**（含 `xcodebuild` 与 `xcrun safari-web-extension-packager`）的 macOS 构建机上直接执行，无需修改任何路径或硬编码 Team ID：

### 1. 工具链预检与资源同步
```sh
cd project
npm run check:toolchain
npm run build:extension
npm run test:extension
```

### 2. 生成双目标 Xcode 工程（自动校验原生集成与 scheme）
本工程包含自定义 SwiftUI 宿主（`LessonFlowApp.swift`）、共享 `KeychainStore.swift`、双份 `.entitlements`、`Info.plist.template`、`Extension-Info.plist.template`、`LessonFlow.xcconfig.template` 与 `AppIcon.appiconset`：

- **推荐（全自动可复现，零手工合并）**：安装 `xcodegen`（`brew install xcodegen`）后运行 `--method xcodegen`（或默认 `--method auto`）。脚本按 `macos-host/project.yml` 生成 `build/xcode/LessonFlow.xcodeproj`，逐项校验 10 类原生集成项且排除 `KeychainStoreTests.swift`，再运行 `xcodebuild -list`。
- **Apple 官方 Packager / 旧 Converter 备用路径**：支持显式传参 `--method packager`（对应 `xcrun safari-web-extension-packager`）或 `--method converter`。由于 Apple 官方脚手架工具不会自动接线上述自定义 SwiftUI 宿主与共享钥匙串双目标配置，脚本的集成校验会**明确报 `BLOCKED`（退出码 `3`）并列出缺失项，绝不误报完整工程生成成功**；在未安装 `xcodegen` 时运行 `--method auto` 同样明确退出码 `3`。

```sh
# 推荐：全自动生成并校验完整双目标工程（零手工合并）
bash safari-extension/scripts/generate-xcode-project.sh --method xcodegen

# 仅生成 Apple 官方 Packager 基准脚手架（未自动集成原生文件时会明确以退出码 3 阻塞）
bash safari-extension/scripts/generate-xcode-project.sh --method packager
```

> 参考文档：[Apple · Packaging a Web Extension for Safari](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari)（当前 Apple 工具为 `xcrun safari-web-extension-packager`，替代旧 `safari-web-extension-converter`）。

### 3. 本地 Debug 验证（阶段 2 → 阶段 3）
```sh
# 无需开发者证书的本地调试构建，或指定本人 DEVELOPMENT_TEAM 开启共享钥匙串组
DEVELOPMENT_TEAM="<YOUR_TEAM_ID>" \
  bash safari-extension/scripts/package-macos.sh --mode debug
```
构建完成后：
1. 打开生成的 `build/release/debug/LessonFlow.app`。
2. 在 Safari「设置 → 高级」勾选「显示网页开发者功能」，在「开发」菜单开启「允许未签名的扩展」（仅限本地 Debug 阶段）。
3. 在 Safari「设置 → 扩展」勾选启用课序扩展并仅对 `mooc1.chaoxing.com` 授权。

### 4. Release 归档、ZIP / DMG 打包与可选公证（阶段 4）
`--mode package` 与 `--mode notarize` 均支持从**干净目录**直接运行（自动先执行 Release 归档构建 `build/release/LessonFlow.app`；如需复用已有构建可显式传 `REUSE_EXISTING_APP=1`）：

```sh
# 预览命令（不执行实际构建/上传，任何 Mac 可运行）
bash safari-extension/scripts/package-macos.sh --mode notarize --dry-run

# 从干净目录直接执行 Release 归档 + 生成 ZIP、DMG 与 SHA256SUMS.txt（不上传公证）
DEVELOPMENT_TEAM="<YOUR_TEAM_ID>" \
  bash safari-extension/scripts/package-macos.sh --mode package

# 正式站外分发（自动构建 Release -> 展开无 $(...) 占位符的 entitlements -> 由内向外签名 -> 核验两端共享钥匙串组 -> notarytool 公证 -> stapler 装订 -> spctl 校验 -> 基于最终装订版 .app 重新打包 ZIP / DMG 与 SHA256SUMS.txt）
DEVELOPMENT_TEAM="<10_CHAR_TEAM_ID>" \
SIGNING_IDENTITY="Developer ID Application: <Your Name> (<10_CHAR_TEAM_ID>)" \
NOTARY_PROFILE="<keychain-notary-profile>" \
  bash safari-extension/scripts/package-macos.sh --mode notarize
```

产物统一输出至 `build/release/`（位于 `.gitignore` 内，不提交进 Git）：
- Debug 应用：`build/release/debug/LessonFlow.app`
- Release 归档与提取应用：`build/release/LessonFlow-v1.0.9.xcarchive`、`build/release/LessonFlow.app`
- 最终分发压缩包与镜像：`build/release/LessonFlow-macOS-v1.0.9.zip`、`build/release/LessonFlow-macOS-v1.0.9.dmg`
- 校验清单：`build/release/SHA256SUMS.txt`（在 `--mode notarize` 中基于公证装订后的最终 ZIP/DMG 重新计算）

参考文档：
- [Apple · Distributing Your Safari Web Extension](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension)
- [Apple · Notarizing macOS Software Before Distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)

---

## 五、签名、公证与第二台 Mac 独立验收清单（待真机执行）

### 签名与公证检查
- [ ] 使用本人 **Developer ID Application** 证书按由内向外顺序（先 `.appex` 后 `.app`）签名，开启 **Hardened Runtime**（`--options runtime`）与安全时间戳（`--timestamp`）。
- [ ] `codesign --verify --deep --strict --verbose=2 LessonFlow.app` 通过。
- [ ] `xcrun notarytool submit <archive> --keychain-profile <profile> --wait` 返回 `Accepted`。
- [ ] `xcrun stapler staple LessonFlow.app` 与 `xcrun stapler validate LessonFlow.app` 通过。
- [ ] `spctl -a -vvv -t execute LessonFlow.app` 通过 Gatekeeper 校验。
- [ ] 确认 `.app` 内不含 `KeychainStoreTests.swift`、个人路径、测试密钥或 `node_modules`。

### 第二台 Mac 独立安装验收
- [ ] 在未安装 Xcode、未安装 Userscripts 的全新 macOS 用户账号下安装已公证的 `LessonFlow.app`。
- [ ] 首次启动通过 Gatekeeper，点击「打开 Safari 扩展设置」并启用，仅对 `mooc1.chaoxing.com` 及内嵌文档子域 `pan-yz.chaoxing.com` 授予网站权限。
- [ ] 确认未配置密钥时视频/音频播放、双 PDF 混排及 4 层跨子域 `pan-yz.chaoxing.com/screen/v2/file_*` 图片式 PDF 阅读、跨页签调度、倍速与脱敏页面诊断均正常工作（0 API 请求）。
- [ ] 导入测试密钥并保存，确认密钥写入当前用户共享钥匙串组（`WhenUnlockedThisDeviceOnly`），切换另一 Safari 配置或另一 macOS 用户账号不可见。
- [ ] 在课程页「设置 → DeepSeek API 管理」点击「验证并刷新余额」，验证 `GET https://api.deepseek.com/user/balance` 多币种精度与错误处理，且不计入答题请求数。
- [ ] 在课程页发起单次原生查看请求后切至 `LessonFlow.app`，核验真实 macOS Touch ID / 本机密码（`LAContext.deviceOwnerAuthentication`）取消、失败与成功流程，特别核验系统认证弹窗引起的焦点变化不会误阻断正常认证，以及 10 秒倒计时、失焦、切后台、锁屏、关闭窗口和换钥后立即隐藏，确认网页与扩展弹窗始终无明文密钥。
- [ ] 使用自编样题验证 `GM.xmlHttpRequest` 经 `background.js` 访问 DeepSeek 官方接口正常，且取消/超时/权限部分失败重试可控。
- [ ] 完成就地升级与完整卸载后，确认 Safari 扩展列表与钥匙串 `local.lessonflow.deepseek` 均无残留。
