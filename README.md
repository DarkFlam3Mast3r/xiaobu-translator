<p align="center"><img src="public/image/icon-128.png" width="88" alt="小布翻译的布偶猫图标"></p>

# 小布翻译 · Xiaobu Translate

在 Chrome 里阅读外语文章时，划词看释义、听发音，顺手把生词和出处一起存下来。回到生词本，可以找到在哪篇文章里遇到过这个词，以及哪些词隔了几天又查了一遍。

[下载 Chrome 安装包](https://github.com/DarkFlam3Mast3r/xiaobu-translator/releases/latest) · [中文使用说明](README.zh-CN.md) · [版本记录](CHANGELOG.md)

![在网页上划词，按音标分别朗读，直接对照两个翻译源](docs/images/panel.png)

## 安装

1. 从 [Releases](https://github.com/DarkFlam3Mast3r/xiaobu-translator/releases/latest) 下载名称为 `xiaobu-translator-版本号.zip` 的安装包，解压到一个固定的文件夹。
2. 在 Chrome 打开 `chrome://extensions/`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的文件夹，然后刷新正在阅读的网页。

**升级时保留原扩展和原目录。** 先备份生词本，再把新版安装包解压到原目录，回到扩展管理页点击「重新加载」。使用源码构建的用户可以在原项目重新构建并重新加载 `build` 目录。

## 从阅读到复习

- **划词翻译**　翻译源默认分别展开。英语多音词的每个音标后都有一个小喇叭，点击可单独听该读音。点星标收藏，随后可打标签或撤销。
- **离线发音**　英语单词默认使用 Luna 美式女声。在「设置 → 朗读」可以试听或切换 Jasper 美式男声，也可以沿用旧版。首次播放需要加载本地模型。
- **查询记录**　按网页或时间回看每次查询，支持搜索、导出和定位原文。整页批量翻译不会填满查询记录。
- **生词本**　按网站、文章、标签筛选。点「反复查」优先查看近 30 天里跨多个日期查过的词。
- **每日复习**　可以只练某篇文章里的词，先看词，再按需查看原句。选「忘了」「有点难」「记得」调整下一次练习。支持撤销上一次评分和预览未来七天的计划。

![生词本里的文章筛选、标签、原句与查询次数](docs/images/vocabulary.png)

<details>
<summary>查看查询记录和每日复习的实际界面</summary>

![查询记录按网页分组](docs/images/history.png)

![每日复习计划](docs/images/review-plan.png)

![每日复习卡片](docs/images/review.png)

</details>

截图使用模拟文章、测试词库和本地模拟翻译源。

## 账号与云同步

[最新安装包](https://github.com/DarkFlam3Mast3r/xiaobu-translator/releases/latest) 已配好云服务。打开「设置 → 账号与云同步」，新用户点「使用 GitHub 登录」，已有小布邮箱账号的用户可继续用原邮箱和密码登录。换电脑时请使用同一账号。

默认只在本机保存。登录后勾选生词本、查询记录或通用设置，点「合并并开启同步」才会开始传输。网页来源和原句默认关闭。右上角显示[待处理条数、进度和上次成功时间](README.zh-CN.md#怎么判断同步是否完成)。

![小布翻译的 GitHub 登录和原邮箱账号入口](docs/images/cloud-login.png)

希望自建服务的用户可参考[部署说明](README.zh-CN.md#自建同步服务)。直接从源码构建时不预填公共服务。

## 隐私与翻译源

- 记录和词卡存放在本机扩展数据库。自动记录默认开启，保存原句默认关闭。在「查询记录 → 记录与隐私」中可以暂停记录、排除网站、精简网址或启用原句保存。
- 选用在线翻译或在线朗读时，相关文字会发送给服务提供方。整页翻译可能发送多个段落。暂停记录只控制本地历史。需要限制在线请求时，请选「仅本机翻译与朗读」，并刷新网页。此模式依赖 Chrome 的翻译能力、已安装的语言包和系统语音。
- 扩展申请所有网站访问权限，用于网页划词、整页翻译及动态内容处理。可通过 Chrome 的扩展权限设置收窄适用网站。
- 导出的词卡和记录是明文文件。请勿将个人导出文件或密钥提交到仓库。原有的「同步设置到其他浏览器」仅传输通用偏好。账号同步另行选择范围。两者都不包含翻译服务密钥。

## 从源码构建

使用 Node.js 24 和 Yarn Classic。下列命令在项目根目录运行。

```sh
corepack yarn@1.22.22 install --frozen-lockfile --ignore-scripts
npm run check-types
npm test
npm run build
```

构建产物位于 `build/`。运行 `npm run test:chrome` 可在独立的临时 Chrome 配置中进行浏览器测试。若 Chrome 安装在其他位置，可将 `XIAOBU_CHROME` 设为对应的可执行文件路径。[测试与升级验证](README.zh-CN.md#本地验证)

## 来源与许可

小布翻译基于 [可可翻译 ScTranslator 5.11.0](https://github.com/chunibyocola/sc-translator-crx) 改造，沿用 [GNU GPL v3](LICENSE)。新增查询记录、来源与原句、频次统计、间隔复习和布偶猫主题等功能。项目保留 [PDF.js 许可](public/pdf-viewer/LICENSE) 和 [音标词典、Kitten TTS、ONNX Runtime Web 和 meSpeak 的来源与许可](public/pronunciation/SOURCE.txt)。
